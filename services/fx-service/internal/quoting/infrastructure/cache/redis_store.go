package cache

import (
	"context"
	"encoding/json"
	"errors"
	"sort"
	"time"

	"github.com/redis/go-redis/v9"

	"github.com/aserron/payments-settlement-engine/services/fx-service/internal/quoting/domain"
)

const (
	rateKeyPrefix     = "fx:rate:"
	snapshotKeyPrefix = "fx:quote:"
	snapshotRetention = 168 * time.Hour // 7 days; never cleared by FlushRates.
)

// RedisStore stores volatile FX rates under fx:rate:* with short TTL and immutable
// historical quote snapshots under fx:quote:* with long retention.
type RedisStore struct {
	client *redis.Client
	clock  domain.Clock
}

// NewRedisStore constructs a RedisStore bound to an existing Redis client.
func NewRedisStore(client *redis.Client, clock domain.Clock) *RedisStore {
	return &RedisStore{client: client, clock: clock}
}

func redisRateKey(from, to string) string {
	return rateKeyPrefix + from + ":" + to
}

func redisSnapshotKey(quoteID string) string {
	return snapshotKeyPrefix + quoteID
}

func (r *RedisStore) GetRate(ctx context.Context, from, to string) (domain.FxQuote, bool, error) {
	raw, err := r.client.Get(ctx, redisRateKey(from, to)).Bytes()
	if errors.Is(err, redis.Nil) {
		return domain.FxQuote{}, false, nil
	}
	if err != nil {
		return domain.FxQuote{}, false, err
	}
	var quote domain.FxQuote
	if err := json.Unmarshal(raw, &quote); err != nil {
		return domain.FxQuote{}, false, err
	}
	return quote, true, nil
}

func (r *RedisStore) SetRate(ctx context.Context, quote domain.FxQuote, ttl time.Duration) error {
	payload, err := json.Marshal(quote)
	if err != nil {
		return err
	}
	return r.client.Set(ctx, redisRateKey(quote.BaseCurrency, quote.QuoteCurrency), payload, ttl).Err()
}

func (r *RedisStore) ListRates(ctx context.Context) ([]domain.FxQuote, error) {
	var keys []string
	var cursor uint64
	for {
		batch, next, err := r.client.Scan(ctx, cursor, rateKeyPrefix+"*", 100).Result()
		if err != nil {
			return nil, err
		}
		keys = append(keys, batch...)
		cursor = next
		if cursor == 0 {
			break
		}
	}

	if len(keys) == 0 {
		return []domain.FxQuote{}, nil
	}

	values, err := r.client.MGet(ctx, keys...).Result()
	if err != nil {
		return nil, err
	}

	now := r.clock.Now().UTC()
	out := make([]domain.FxQuote, 0, len(values))
	for _, v := range values {
		s, ok := v.(string)
		if !ok {
			continue
		}
		var quote domain.FxQuote
		if err := json.Unmarshal([]byte(s), &quote); err != nil {
			continue
		}
		if now.Before(quote.ExpiresAt) {
			out = append(out, quote)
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

func (r *RedisStore) FlushRates(ctx context.Context) error {
	var cursor uint64
	for {
		batch, next, err := r.client.Scan(ctx, cursor, rateKeyPrefix+"*", 100).Result()
		if err != nil {
			return err
		}
		if len(batch) > 0 {
			if err := r.client.Del(ctx, batch...).Err(); err != nil {
				return err
			}
		}
		cursor = next
		if cursor == 0 {
			break
		}
	}
	return nil
}

func (r *RedisStore) Ping(ctx context.Context) error {
	return r.client.Ping(ctx).Err()
}

func (r *RedisStore) SaveSnapshot(ctx context.Context, quote domain.FxQuote) error {
	payload, err := json.Marshal(quote)
	if err != nil {
		return err
	}
	return r.client.Set(ctx, redisSnapshotKey(quote.QuoteID), payload, snapshotRetention).Err()
}

func (r *RedisStore) GetSnapshot(ctx context.Context, quoteID string) (domain.FxQuote, bool, error) {
	raw, err := r.client.Get(ctx, redisSnapshotKey(quoteID)).Bytes()
	if errors.Is(err, redis.Nil) {
		return domain.FxQuote{}, false, nil
	}
	if err != nil {
		return domain.FxQuote{}, false, err
	}
	var quote domain.FxQuote
	if err := json.Unmarshal(raw, &quote); err != nil {
		return domain.FxQuote{}, false, err
	}
	return quote, true, nil
}
