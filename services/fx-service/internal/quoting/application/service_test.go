package application_test

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/aserron/payments-settlement-engine/services/fx-service/internal/quoting/application"
	"github.com/aserron/payments-settlement-engine/services/fx-service/internal/quoting/domain"
	"github.com/aserron/payments-settlement-engine/services/fx-service/internal/quoting/infrastructure/cache"
	"github.com/aserron/payments-settlement-engine/services/fx-service/internal/quoting/infrastructure/faults"
)

type fakeClock struct {
	mu  sync.Mutex
	now time.Time
}

func newFakeClock(t time.Time) *fakeClock { return &fakeClock{now: t} }

func (c *fakeClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

func (c *fakeClock) Advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
}

type stubProvider struct {
	name      string
	rate      string
	calls     atomic.Int64
	delay     time.Duration
	failErr   error
	supported bool
}

func (p *stubProvider) Name() string { return p.name }

func (p *stubProvider) IsSupported(code string) bool {
	if p.supported {
		return true
	}
	return code == "USD" || code == "EUR" || code == "GBP"
}

func (p *stubProvider) FetchRate(ctx context.Context, from, to string) (domain.FixedDecimal, error) {
	p.calls.Add(1)
	if p.delay > 0 {
		select {
		case <-time.After(p.delay):
		case <-ctx.Done():
			return domain.FixedDecimal{}, ctx.Err()
		}
	}
	if p.failErr != nil {
		return domain.FixedDecimal{}, p.failErr
	}
	return domain.ParseFixedDecimal(p.rate)
}

func newTestService(
	primary, fallback domain.RateProvider,
	clock *fakeClock,
	ttl time.Duration,
) (*application.QuotingService, *faults.MemoryFaultController) {
	store := cache.NewMemoryStore(clock)
	fc := faults.NewMemoryFaultController()
	svc := application.NewQuotingService(
		primary,
		fallback,
		store,
		store,
		fc,
		clock,
		50,
		ttl,
	)
	return svc, fc
}

func TestSingleflightCoalescesConcurrentStampede(t *testing.T) {
	clock := newFakeClock(time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC))
	primary := &stubProvider{name: "primary-mock", rate: "1.08425000", delay: 40 * time.Millisecond}
	fallback := &stubProvider{name: "fallback-mock", rate: "1.08400000"}
	svc, _ := newTestService(primary, fallback, clock, 30*time.Second)

	const callers = 50
	results := make([]domain.FxQuote, callers)
	errs := make([]error, callers)

	start := make(chan struct{})
	var wg sync.WaitGroup
	wg.Add(callers)

	for i := 0; i < callers; i++ {
		go func(idx int) {
			defer wg.Done()
			<-start
			results[idx], errs[idx] = svc.GetQuote(context.Background(), "EUR", "USD")
		}(i)
	}

	close(start)
	wg.Wait()

	if got := primary.calls.Load(); got != 1 {
		t.Fatalf("expected singleflight to coalesce %d callers into 1 upstream fetch, got %d", callers, got)
	}

	first := results[0]
	for i := 0; i < callers; i++ {
		if errs[i] != nil {
			t.Fatalf("caller %d returned error: %v", i, errs[i])
		}
		if results[i].QuoteID != first.QuoteID {
			t.Fatalf("caller %d quote_id = %q, want %q", i, results[i].QuoteID, first.QuoteID)
		}
		if results[i].EffectiveRate != first.EffectiveRate {
			t.Fatalf("caller %d effective_rate = %q, want %q", i, results[i].EffectiveRate, first.EffectiveRate)
		}
	}

	snap, err := svc.GetQuoteSnapshot(context.Background(), first.QuoteID)
	if err != nil {
		t.Fatalf("expected snapshot lookup to succeed: %v", err)
	}
	if snap.QuoteID != first.QuoteID {
		t.Fatalf("snapshot quote_id mismatch: got %q, want %q", snap.QuoteID, first.QuoteID)
	}
}

func TestCacheHitTTLExpiryAndFlushPreservesSnapshots(t *testing.T) {
	clock := newFakeClock(time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC))
	primary := &stubProvider{name: "primary-mock", rate: "1.08425000"}
	fallback := &stubProvider{name: "fallback-mock", rate: "1.08400000"}
	svc, _ := newTestService(primary, fallback, clock, 30*time.Second)

	q1, err := svc.GetQuote(context.Background(), "EUR", "USD")
	if err != nil {
		t.Fatal(err)
	}
	q1Cached, err := svc.GetQuote(context.Background(), "EUR", "USD")
	if err != nil {
		t.Fatal(err)
	}
	if q1Cached.QuoteID != q1.QuoteID {
		t.Fatalf("expected cache hit to return %q, got %q", q1.QuoteID, q1Cached.QuoteID)
	}
	if primary.calls.Load() != 1 {
		t.Fatalf("expected 1 upstream call on cache hit, got %d", primary.calls.Load())
	}

	// Advance clock past TTL -> fresh fetch, both snapshots remain intact.
	clock.Advance(31 * time.Second)
	q2, err := svc.GetQuote(context.Background(), "EUR", "USD")
	if err != nil {
		t.Fatal(err)
	}
	if q2.QuoteID == q1.QuoteID {
		t.Fatal("expected new quote_id after TTL expiry")
	}
	if primary.calls.Load() != 2 {
		t.Fatalf("expected 2 upstream calls after TTL expiry, got %d", primary.calls.Load())
	}

	// Flush rate cache -> ListRates empty, snapshots still retrievable.
	if err := svc.FlushCache(context.Background()); err != nil {
		t.Fatal(err)
	}
	rates, err := svc.ListRates(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(rates.Rates) != 0 {
		t.Fatalf("expected empty rate cache after flush, got %d", len(rates.Rates))
	}

	for _, id := range []string{q1.QuoteID, q2.QuoteID} {
		if _, err := svc.GetQuoteSnapshot(context.Background(), id); err != nil {
			t.Fatalf("snapshot %q lost after cache flush: %v", id, err)
		}
	}
}

func TestFaultHooksFailoverOutageAndLatency(t *testing.T) {
	clock := newFakeClock(time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC))
	primary := &stubProvider{name: "primary-mock", rate: "1.08425000"}
	fallback := &stubProvider{name: "fallback-mock", rate: "1.08400000"}
	svc, fc := newTestService(primary, fallback, clock, 30*time.Second)

	// Forced primary failover.
	if _, err := fc.Set(domain.FaultConfig{PrimaryFailover: true, LatencyMs: 25}); err != nil {
		t.Fatal(err)
	}
	start := time.Now()
	q, err := svc.GetQuote(context.Background(), "EUR", "USD")
	elapsed := time.Since(start)
	if err != nil {
		t.Fatalf("unexpected failover error: %v", err)
	}
	if q.Provider != "fallback-mock" {
		t.Fatalf("expected provider fallback-mock, got %q", q.Provider)
	}
	if primary.calls.Load() != 0 {
		t.Fatalf("expected primary not called under primary_failover, got %d", primary.calls.Load())
	}
	if elapsed < 20*time.Millisecond {
		t.Fatalf("expected injected latency >= 20ms, got %v", elapsed)
	}

	// Outage fails fast even with warm cache.
	if _, err := svc.ConfigureFaults(context.Background(), domain.FaultConfig{OutageEnabled: true}); err != nil {
		t.Fatal(err)
	}
	_, err = svc.GetQuote(context.Background(), "EUR", "USD")
	if !errors.Is(err, domain.ErrServiceUnavailable) {
		t.Fatalf("expected ErrServiceUnavailable during outage, got %v", err)
	}
	if fallback.calls.Load() != 1 {
		t.Fatalf("expected no upstream call during outage, got %d", fallback.calls.Load())
	}
}

type restrictedStubProvider struct {
	name      string
	supported map[string]bool
	rate      string
	failErr   error
	calls     atomic.Int64
}

func (p *restrictedStubProvider) Name() string { return p.name }

func (p *restrictedStubProvider) IsSupported(code string) bool { return p.supported[code] }

func (p *restrictedStubProvider) FetchRate(_ context.Context, from, to string) (domain.FixedDecimal, error) {
	p.calls.Add(1)
	if !p.IsSupported(from) || !p.IsSupported(to) {
		return domain.FixedDecimal{}, domain.ErrUnsupportedCurrencyPair
	}
	if p.failErr != nil {
		return domain.FixedDecimal{}, p.failErr
	}
	return domain.ParseFixedDecimal(p.rate)
}

func TestFailoverOnPrimaryUnsupportedOrPartialCurrencyMatrix(t *testing.T) {
	clock := newFakeClock(time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC))
	primary := &restrictedStubProvider{
		name:      "frankfurter",
		supported: map[string]bool{"USD": true, "EUR": true, "CNY": true},
		rate:      "0.94473000",
	}
	fallback := &restrictedStubProvider{
		name:      "fallback-mock",
		supported: map[string]bool{"USD": true, "EUR": true, "UYU": true},
		rate:      "42.55000000",
	}
	svc, _ := newTestService(primary, fallback, clock, 30*time.Second)

	// USD->UYU unsupported on primary -> seamlessly falls back to fallback-mock.
	q, err := svc.GetQuote(context.Background(), "USD", "UYU")
	if err != nil {
		t.Fatalf("USD->UYU unexpected error: %v", err)
	}
	if q.Provider != "fallback-mock" {
		t.Fatalf("USD->UYU provider = %q, want fallback-mock", q.Provider)
	}

	// CNY->UYU has no common provider -> 422 ErrUnsupportedCurrencyPair (not 503).
	if _, err := svc.GetQuote(context.Background(), "CNY", "UYU"); !errors.Is(err, domain.ErrUnsupportedCurrencyPair) {
		t.Fatalf("CNY->UYU err = %v, want ErrUnsupportedCurrencyPair", err)
	}

	// CNY->USD supported by primary, but primary errors and fallback lacks CNY -> 503 ErrServiceUnavailable.
	primary.failErr = errors.New("upstream 502")
	if _, err := svc.GetQuote(context.Background(), "CNY", "USD"); !errors.Is(err, domain.ErrServiceUnavailable) {
		t.Fatalf("CNY->USD during primary error = %v, want ErrServiceUnavailable", err)
	}
}
