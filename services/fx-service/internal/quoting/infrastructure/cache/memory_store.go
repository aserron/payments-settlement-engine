package cache

import (
	"context"
	"sort"
	"sync"
	"time"

	"github.com/aserron/payments-settlement-engine/services/fx-service/internal/quoting/domain"
)

type cachedRate struct {
	quote     domain.FxQuote
	expiresAt time.Time
}

// MemoryStore is a thread-safe in-memory QuoteCache and SnapshotStore for unit and HTTP tests.
type MemoryStore struct {
	mu        sync.RWMutex
	clock     domain.Clock
	rates     map[string]cachedRate
	snapshots map[string]domain.FxQuote
}

// NewMemoryStore creates an empty MemoryStore bound to the provided Clock.
func NewMemoryStore(clock domain.Clock) *MemoryStore {
	return &MemoryStore{
		clock:     clock,
		rates:     make(map[string]cachedRate),
		snapshots: make(map[string]domain.FxQuote),
	}
}

func pairKey(from, to string) string {
	return from + ":" + to
}

func (m *MemoryStore) GetRate(_ context.Context, from, to string) (domain.FxQuote, bool, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	entry, ok := m.rates[pairKey(from, to)]
	if !ok {
		return domain.FxQuote{}, false, nil
	}
	if !m.clock.Now().UTC().Before(entry.expiresAt) {
		return domain.FxQuote{}, false, nil
	}
	return entry.quote, true, nil
}

func (m *MemoryStore) SetRate(_ context.Context, quote domain.FxQuote, ttl time.Duration) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.rates[pairKey(quote.BaseCurrency, quote.QuoteCurrency)] = cachedRate{
		quote:     quote,
		expiresAt: m.clock.Now().UTC().Add(ttl),
	}
	return nil
}

func (m *MemoryStore) ListRates(_ context.Context) ([]domain.FxQuote, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	now := m.clock.Now().UTC()
	out := make([]domain.FxQuote, 0, len(m.rates))
	for _, entry := range m.rates {
		if now.Before(entry.expiresAt) {
			out = append(out, entry.quote)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].BaseCurrency != out[j].BaseCurrency {
			return out[i].BaseCurrency < out[j].BaseCurrency
		}
		return out[i].QuoteCurrency < out[j].QuoteCurrency
	})
	return out, nil
}

func (m *MemoryStore) FlushRates(_ context.Context) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.rates = make(map[string]cachedRate)
	return nil
}

func (m *MemoryStore) Ping(_ context.Context) error {
	return nil
}

func (m *MemoryStore) SaveSnapshot(_ context.Context, quote domain.FxQuote) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.snapshots[quote.QuoteID] = quote
	return nil
}

func (m *MemoryStore) GetSnapshot(_ context.Context, quoteID string) (domain.FxQuote, bool, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	q, ok := m.snapshots[quoteID]
	return q, ok, nil
}
