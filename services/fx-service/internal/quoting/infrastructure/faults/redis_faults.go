package faults

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"time"

	"github.com/redis/go-redis/v9"

	"github.com/aserron/payments-settlement-engine/services/fx-service/internal/quoting/domain"
)

const redisFaultsKey = "fx:faults"

// RedisFaultController shares runtime fault configuration across horizontal fx-service
// instances via Redis while maintaining a local atomic fallback snapshot.
type RedisFaultController struct {
	client *redis.Client
	mu     sync.RWMutex
	local  domain.FaultConfig
}

// NewRedisFaultController constructs a Redis-backed FaultController.
func NewRedisFaultController(client *redis.Client) *RedisFaultController {
	return &RedisFaultController{client: client}
}

func (c *RedisFaultController) Get() domain.FaultConfig {
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()

	raw, err := c.client.Get(ctx, redisFaultsKey).Bytes()
	if err == nil {
		var cfg domain.FaultConfig
		if json.Unmarshal(raw, &cfg) == nil && cfg.Validate() == nil {
			c.mu.Lock()
			c.local = cfg
			c.mu.Unlock()
			return cfg
		}
	}
	if errors.Is(err, redis.Nil) {
		c.mu.Lock()
		c.local = domain.FaultConfig{}
		c.mu.Unlock()
		return domain.FaultConfig{}
	}

	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.local
}

func (c *RedisFaultController) Set(cfg domain.FaultConfig) (domain.FaultConfig, error) {
	if err := cfg.Validate(); err != nil {
		return domain.FaultConfig{}, err
	}
	payload, err := json.Marshal(cfg)
	if err != nil {
		return domain.FaultConfig{}, err
	}

	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if err := c.client.Set(ctx, redisFaultsKey, payload, 0).Err(); err != nil {
		return domain.FaultConfig{}, err
	}

	c.mu.Lock()
	c.local = cfg
	c.mu.Unlock()
	return cfg, nil
}
