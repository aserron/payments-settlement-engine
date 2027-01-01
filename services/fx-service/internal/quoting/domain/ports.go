package domain

import (
	"context"
	"time"
)

// RateProvider fetches raw base exchange rates for a currency pair.
type RateProvider interface {
	Name() string
	IsSupported(code string) bool
	FetchRate(ctx context.Context, from, to string) (FixedDecimal, error)
}

// CurrencyLister is optionally implemented by providers that expose their supported ISO currency catalog.
type CurrencyLister interface {
	SupportedCurrencies() []string
}

// UpstreamOriginProvider is optionally implemented by HTTP providers with a configured upstream base URL.
type UpstreamOriginProvider interface {
	BaseURL() string
}

// QuoteCache stores volatile, TTL-bounded active FX rates.
type QuoteCache interface {
	GetRate(ctx context.Context, from, to string) (FxQuote, bool, error)
	SetRate(ctx context.Context, quote FxQuote, ttl time.Duration) error
	ListRates(ctx context.Context) ([]FxQuote, error)
	FlushRates(ctx context.Context) error
	Ping(ctx context.Context) error
}

// SnapshotStore stores immutable historical FX quote snapshots separately from the volatile cache.
type SnapshotStore interface {
	SaveSnapshot(ctx context.Context, quote FxQuote) error
	GetSnapshot(ctx context.Context, quoteID string) (FxQuote, bool, error)
}

// FaultController exposes runtime fault-injection settings.
type FaultController interface {
	Get() FaultConfig
	Set(cfg FaultConfig) (FaultConfig, error)
}

// Clock abstracts time lookup for deterministic TTL testing.
type Clock interface {
	Now() time.Time
}
