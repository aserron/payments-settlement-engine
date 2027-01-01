package domain

import (
	"fmt"
	"regexp"
	"time"

	"github.com/google/uuid"
)

const (
	// MaxLatencyMs is the inclusive maximum artificial latency for fault injection.
	MaxLatencyMs = 30_000
)

var currencySyntaxPattern = regexp.MustCompile(`^[A-Z]{3}$`)

// FxQuote is an immutable, time-bounded exchange rate snapshot.
type FxQuote struct {
	QuoteID       string    `json:"quote_id"`
	BaseCurrency  string    `json:"base_currency"`
	QuoteCurrency string    `json:"quote_currency"`
	BaseRate      string    `json:"base_rate"`
	SpreadBps     int       `json:"spread_bps"`
	EffectiveRate string    `json:"effective_rate"`
	Provider      string    `json:"provider"`
	QuotedAt      time.Time `json:"quoted_at"`
	ExpiresAt     time.Time `json:"expires_at"`
}

// FxRateList matches the OpenAPI FxRateList response schema.
type FxRateList struct {
	Rates     []FxQuote `json:"rates"`
	FetchedAt time.Time `json:"fetched_at"`
}

// FxStatsCounters captures real atomic runtime request, cache, and failover counts.
type FxStatsCounters struct {
	TotalRequests         int64 `json:"total_requests"`
	CacheHits             int64 `json:"cache_hits"`
	CacheMisses           int64 `json:"cache_misses"`
	IdentityQuotes        int64 `json:"identity_quotes"`
	PrimarySuccesses      int64 `json:"primary_successes"`
	PrimaryErrors         int64 `json:"primary_errors"`
	FallbackUses          int64 `json:"fallback_uses"`
	OutageRejections      int64 `json:"outage_rejections"`
	SingleflightCoalesced int64 `json:"singleflight_coalesced"`
}

// FxServiceStats exposes fx-service runtime configuration, counters, fault state, and cached quotes.
type FxServiceStats struct {
	Service            string          `json:"service"`
	PrimaryProvider    string          `json:"primary_provider"`
	FallbackProvider   string          `json:"fallback_provider"`
	UpstreamOrigin     string          `json:"upstream_origin,omitempty"`
	SpreadBps          int             `json:"spread_bps"`
	CacheTTLSeconds    int             `json:"cache_ttl_seconds"`
	UptimeSeconds      int64           `json:"uptime_seconds"`
	StartedAt          time.Time       `json:"started_at"`
	FetchedAt          time.Time       `json:"fetched_at"`
	PrimaryCurrencies  []string        `json:"primary_currencies"`
	FallbackCurrencies []string        `json:"fallback_currencies"`
	Faults             FaultConfig     `json:"faults"`
	CachedPairs        int             `json:"cached_pairs"`
	CacheHitRatioPct   string          `json:"cache_hit_ratio_pct"`
	Counters           FxStatsCounters `json:"counters"`
	Rates              []FxQuote       `json:"rates"`
}

// FaultConfig defines deterministic fault-injection hooks for resilience testing.
type FaultConfig struct {
	OutageEnabled   bool `json:"outage_enabled"`
	LatencyMs       int  `json:"latency_ms"`
	PrimaryFailover bool `json:"primary_failover"`
}

// Validate checks FaultConfig bounds against the OpenAPI contract.
func (c FaultConfig) Validate() error {
	if c.LatencyMs < 0 || c.LatencyMs > MaxLatencyMs {
		return fmt.Errorf("%w: latency_ms must be between 0 and %d", ErrInvalidFaultConfig, MaxLatencyMs)
	}
	return nil
}

// ValidateCurrencySyntax enforces ISO 4217 uppercase 3-letter syntax.
func ValidateCurrencySyntax(code string) error {
	if !currencySyntaxPattern.MatchString(code) {
		return fmt.Errorf("%w: %q must match ^[A-Z]{3}$", ErrInvalidCurrencyParam, code)
	}
	return nil
}

// NewQuoteID returns a time-ordered UUIDv7 quote identifier prefixed with fxq_.
func NewQuoteID() string {
	id, err := uuid.NewV7()
	if err != nil {
		id = uuid.New()
	}
	return "fxq_" + id.String()
}
