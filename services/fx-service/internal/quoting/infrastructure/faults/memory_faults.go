package faults

import (
	"sync"

	"github.com/aserron/payments-settlement-engine/services/fx-service/internal/quoting/domain"
)

// MemoryFaultController guards FaultConfig with an RWMutex.
type MemoryFaultController struct {
	mu  sync.RWMutex
	cfg domain.FaultConfig
}

// NewMemoryFaultController returns a controller with all faults disabled.
func NewMemoryFaultController() *MemoryFaultController {
	return &MemoryFaultController{}
}

func (c *MemoryFaultController) Get() domain.FaultConfig {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.cfg
}

func (c *MemoryFaultController) Set(cfg domain.FaultConfig) (domain.FaultConfig, error) {
	if err := cfg.Validate(); err != nil {
		return domain.FaultConfig{}, err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.cfg = cfg
	return c.cfg, nil
}
