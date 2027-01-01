package application

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"sync/atomic"
	"time"

	"golang.org/x/sync/singleflight"

	"github.com/aserron/payments-settlement-engine/services/fx-service/internal/quoting/domain"
)

type serviceCounters struct {
	totalRequests        atomic.Int64
	cacheHits            atomic.Int64
	cacheMisses          atomic.Int64
	identityQuotes       atomic.Int64
	primarySuccesses     atomic.Int64
	primaryErrors        atomic.Int64
	fallbackUses         atomic.Int64
	outageRejections     atomic.Int64
	singleflightEntries  atomic.Int64
	singleflightExecutes atomic.Int64
}

// QuotingService orchestrates FX quoting with singleflight stampede protection,
// Redis TTL caching, immutable snapshot persistence, provider failover, and fault hooks.
type QuotingService struct {
	primary   domain.RateProvider
	fallback  domain.RateProvider
	cache     domain.QuoteCache
	snapshots domain.SnapshotStore
	faults    domain.FaultController
	clock     domain.Clock
	spreadBps int
	ttl       time.Duration
	startedAt time.Time
	counters  serviceCounters
	sfGroup   singleflight.Group
}

// NewQuotingService constructs a QuotingService.
func NewQuotingService(
	primary domain.RateProvider,
	fallback domain.RateProvider,
	cache domain.QuoteCache,
	snapshots domain.SnapshotStore,
	faults domain.FaultController,
	clock domain.Clock,
	spreadBps int,
	ttl time.Duration,
) *QuotingService {
	return &QuotingService{
		primary:   primary,
		fallback:  fallback,
		cache:     cache,
		snapshots: snapshots,
		faults:    faults,
		clock:     clock,
		spreadBps: spreadBps,
		ttl:       ttl,
		startedAt: clock.Now().UTC(),
	}
}

// GetQuote returns a cached or freshly fetched spread-adjusted FX quote.
// Concurrent cache misses for the same pair are coalesced into one upstream fetch.
func (s *QuotingService) GetQuote(ctx context.Context, from, to string) (domain.FxQuote, error) {
	if err := domain.ValidateCurrencySyntax(from); err != nil {
		return domain.FxQuote{}, err
	}
	if err := domain.ValidateCurrencySyntax(to); err != nil {
		return domain.FxQuote{}, err
	}
	if s.faults.Get().OutageEnabled {
		s.counters.totalRequests.Add(1)
		s.counters.outageRejections.Add(1)
		return domain.FxQuote{}, fmt.Errorf("%w: outage fault injection enabled", domain.ErrServiceUnavailable)
	}
	var pairSupported bool
	if from == to {
		pairSupported = s.primary.IsSupported(from) || (s.fallback != nil && s.fallback.IsSupported(from))
	} else {
		pairSupported = (s.primary.IsSupported(from) && s.primary.IsSupported(to)) ||
			(s.fallback != nil && s.fallback.IsSupported(from) && s.fallback.IsSupported(to))
	}
	if !pairSupported {
		return domain.FxQuote{}, fmt.Errorf("%w: unsupported currency pair %s/%s", domain.ErrUnsupportedCurrencyPair, from, to)
	}

	s.counters.totalRequests.Add(1)

	if from == to {
		now := s.clock.Now().UTC()
		quote := domain.FxQuote{
			QuoteID:       domain.NewQuoteID(),
			BaseCurrency:  from,
			QuoteCurrency: to,
			BaseRate:      "1.00000000",
			SpreadBps:     0,
			EffectiveRate: "1.00000000",
			Provider:      "identity",
			QuotedAt:      now,
			ExpiresAt:     now.Add(s.ttl),
		}
		if err := s.snapshots.SaveSnapshot(ctx, quote); err != nil {
			return domain.FxQuote{}, err
		}
		s.counters.identityQuotes.Add(1)
		return quote, nil
	}

	if cached, ok, err := s.cache.GetRate(ctx, from, to); err == nil && ok {
		if s.clock.Now().UTC().Before(cached.ExpiresAt) {
			s.counters.cacheHits.Add(1)
			return cached, nil
		}
	}

	s.counters.cacheMisses.Add(1)
	s.counters.singleflightEntries.Add(1)
	key := from + ":" + to
	val, err, _ := s.sfGroup.Do(key, func() (any, error) {
		s.counters.singleflightExecutes.Add(1)
		// Use a detached bounded context so canceling one caller does not abort coalesced peers.
		fetchCtx, cancel := context.WithTimeout(context.Background(), 35*time.Second)
		defer cancel()

		// Re-check cache in case a preceding flight just populated it.
		if cached, ok, err := s.cache.GetRate(fetchCtx, from, to); err == nil && ok {
			if s.clock.Now().UTC().Before(cached.ExpiresAt) {
				return cached, nil
			}
		}

		faultCfg := s.faults.Get()
		if faultCfg.OutageEnabled {
			return domain.FxQuote{}, fmt.Errorf("%w: outage fault injection enabled", domain.ErrServiceUnavailable)
		}
		if faultCfg.LatencyMs > 0 {
			timer := time.NewTimer(time.Duration(faultCfg.LatencyMs) * time.Millisecond)
			select {
			case <-timer.C:
			case <-fetchCtx.Done():
				timer.Stop()
				return domain.FxQuote{}, fmt.Errorf("%w: upstream timeout", domain.ErrServiceUnavailable)
			}
		}

		baseRate, providerName, err := s.fetchWithFailover(fetchCtx, from, to, faultCfg.PrimaryFailover)
		if err != nil {
			return domain.FxQuote{}, err
		}

		effectiveRate, err := domain.ApplySpreadBps(baseRate, s.spreadBps)
		if err != nil {
			return domain.FxQuote{}, err
		}

		now := s.clock.Now().UTC()
		quote := domain.FxQuote{
			QuoteID:       domain.NewQuoteID(),
			BaseCurrency:  from,
			QuoteCurrency: to,
			BaseRate:      baseRate.Format(),
			SpreadBps:     s.spreadBps,
			EffectiveRate: effectiveRate.Format(),
			Provider:      providerName,
			QuotedAt:      now,
			ExpiresAt:     now.Add(s.ttl),
		}

		// Persist immutable snapshot before populating volatile cache.
		if err := s.snapshots.SaveSnapshot(fetchCtx, quote); err != nil {
			return domain.FxQuote{}, err
		}
		if err := s.cache.SetRate(fetchCtx, quote, s.ttl); err != nil {
			return domain.FxQuote{}, err
		}
		return quote, nil
	})
	if err != nil {
		return domain.FxQuote{}, err
	}
	return val.(domain.FxQuote), nil
}

func (s *QuotingService) fetchWithFailover(
	ctx context.Context,
	from, to string,
	forceFailover bool,
) (domain.FixedDecimal, string, error) {
	var primaryErr error
	if !forceFailover {
		rate, err := s.primary.FetchRate(ctx, from, to)
		if err == nil {
			s.counters.primarySuccesses.Add(1)
			return rate, s.primary.Name(), nil
		}
		primaryErr = err
		s.counters.primaryErrors.Add(1)
	}

	if s.fallback == nil {
		if errors.Is(primaryErr, domain.ErrUnsupportedCurrencyPair) {
			return domain.FixedDecimal{}, "", primaryErr
		}
		return domain.FixedDecimal{}, "", fmt.Errorf("%w: primary provider failed", domain.ErrServiceUnavailable)
	}

	rate, fallbackErr := s.fallback.FetchRate(ctx, from, to)
	if fallbackErr != nil {
		if errors.Is(fallbackErr, domain.ErrUnsupportedCurrencyPair) &&
			(forceFailover || errors.Is(primaryErr, domain.ErrUnsupportedCurrencyPair)) {
			return domain.FixedDecimal{}, "", fallbackErr
		}
		return domain.FixedDecimal{}, "", fmt.Errorf("%w: all providers failed", domain.ErrServiceUnavailable)
	}
	s.counters.fallbackUses.Add(1)
	return rate, s.fallback.Name(), nil
}

// GetQuoteSnapshot fetches an immutable historical quote snapshot by ID.
func (s *QuotingService) GetQuoteSnapshot(ctx context.Context, quoteID string) (domain.FxQuote, error) {
	quote, ok, err := s.snapshots.GetSnapshot(ctx, quoteID)
	if err != nil {
		return domain.FxQuote{}, err
	}
	if !ok {
		return domain.FxQuote{}, fmt.Errorf("%w: %s", domain.ErrQuoteNotFound, quoteID)
	}
	return quote, nil
}

// ListRates returns currently cached FX rates.
func (s *QuotingService) ListRates(ctx context.Context) (domain.FxRateList, error) {
	if s.faults.Get().OutageEnabled {
		return domain.FxRateList{}, fmt.Errorf("%w: outage fault injection enabled", domain.ErrServiceUnavailable)
	}
	rates, err := s.cache.ListRates(ctx)
	if err != nil {
		return domain.FxRateList{}, err
	}
	if rates == nil {
		rates = []domain.FxQuote{}
	}
	return domain.FxRateList{
		Rates:     rates,
		FetchedAt: s.clock.Now().UTC(),
	}, nil
}

// GetStats returns live fx-service configuration, atomic counters, fault state, and cached rates.
func (s *QuotingService) GetStats(ctx context.Context) (domain.FxServiceStats, error) {
	rates, err := s.cache.ListRates(ctx)
	if err != nil {
		return domain.FxServiceStats{}, err
	}
	if rates == nil {
		rates = []domain.FxQuote{}
	}
	sort.Slice(rates, func(i, j int) bool {
		if rates[i].BaseCurrency == rates[j].BaseCurrency {
			return rates[i].QuoteCurrency < rates[j].QuoteCurrency
		}
		return rates[i].BaseCurrency < rates[j].BaseCurrency
	})

	now := s.clock.Now().UTC()
	uptime := int64(now.Sub(s.startedAt).Seconds())
	if uptime < 0 {
		uptime = 0
	}

	hits := s.counters.cacheHits.Load()
	misses := s.counters.cacheMisses.Load()
	lookups := hits + misses
	hitRatio := "0.00"
	if lookups > 0 {
		pctHundredths := (hits * 10_000) / lookups
		hitRatio = fmt.Sprintf("%d.%02d", pctHundredths/100, pctHundredths%100)
	}

	entries := s.counters.singleflightEntries.Load()
	executes := s.counters.singleflightExecutes.Load()
	coalesced := max(int64(0), entries-executes)

	primaryCurrencies := []string{}
	if lister, ok := s.primary.(domain.CurrencyLister); ok {
		primaryCurrencies = lister.SupportedCurrencies()
	}
	fallbackCurrencies := []string{}
	fallbackName := ""
	if s.fallback != nil {
		fallbackName = s.fallback.Name()
		if lister, ok := s.fallback.(domain.CurrencyLister); ok {
			fallbackCurrencies = lister.SupportedCurrencies()
		}
	}
	upstreamOrigin := ""
	if originProvider, ok := s.primary.(domain.UpstreamOriginProvider); ok {
		upstreamOrigin = originProvider.BaseURL()
	}

	return domain.FxServiceStats{
		Service:            "fx-service",
		PrimaryProvider:    s.primary.Name(),
		FallbackProvider:   fallbackName,
		UpstreamOrigin:     upstreamOrigin,
		SpreadBps:          s.spreadBps,
		CacheTTLSeconds:    int(s.ttl.Seconds()),
		UptimeSeconds:      uptime,
		StartedAt:          s.startedAt,
		FetchedAt:          now,
		PrimaryCurrencies:  primaryCurrencies,
		FallbackCurrencies: fallbackCurrencies,
		Faults:             s.faults.Get(),
		CachedPairs:        len(rates),
		CacheHitRatioPct:   hitRatio,
		Counters: domain.FxStatsCounters{
			TotalRequests:         s.counters.totalRequests.Load(),
			CacheHits:             hits,
			CacheMisses:           misses,
			IdentityQuotes:        s.counters.identityQuotes.Load(),
			PrimarySuccesses:      s.counters.primarySuccesses.Load(),
			PrimaryErrors:         s.counters.primaryErrors.Load(),
			FallbackUses:          s.counters.fallbackUses.Load(),
			OutageRejections:      s.counters.outageRejections.Load(),
			SingleflightCoalesced: coalesced,
		},
		Rates: rates,
	}, nil
}

// FlushCache clears only the volatile rate cache; historical snapshots remain intact.
func (s *QuotingService) FlushCache(ctx context.Context) error {
	return s.cache.FlushRates(ctx)
}

// ConfigureFaults validates and updates runtime fault-injection flags.
func (s *QuotingService) ConfigureFaults(_ context.Context, cfg domain.FaultConfig) (domain.FaultConfig, error) {
	return s.faults.Set(cfg)
}

// Ping checks cache connectivity for health probes.
func (s *QuotingService) Ping(ctx context.Context) error {
	return s.cache.Ping(ctx)
}
