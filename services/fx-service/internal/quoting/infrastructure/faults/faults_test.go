package faults_test

import (
	"sync"
	"testing"

	"github.com/aserron/payments-settlement-engine/services/fx-service/internal/quoting/domain"
	"github.com/aserron/payments-settlement-engine/services/fx-service/internal/quoting/infrastructure/faults"
)

func TestMemoryFaultControllerConcurrentAccessRaceFree(t *testing.T) {
	ctrl := faults.NewMemoryFaultController()
	var wg sync.WaitGroup
	for i := 0; i < 32; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			for j := 0; j < 25; j++ {
				_, _ = ctrl.Set(domain.FaultConfig{
					OutageEnabled:   (idx+j)%2 == 0,
					LatencyMs:       (idx * 10) % 100,
					PrimaryFailover: j%3 == 0,
				})
				cfg := ctrl.Get()
				if err := cfg.Validate(); err != nil {
					t.Errorf("invalid concurrent fault state: %v", err)
				}
			}
		}(i)
	}
	wg.Wait()
}
