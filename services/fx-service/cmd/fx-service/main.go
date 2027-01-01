package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/redis/go-redis/v9"

	"github.com/aserron/payments-settlement-engine/services/fx-service/internal/quoting/application"
	"github.com/aserron/payments-settlement-engine/services/fx-service/internal/quoting/domain"
	"github.com/aserron/payments-settlement-engine/services/fx-service/internal/quoting/infrastructure/cache"
	"github.com/aserron/payments-settlement-engine/services/fx-service/internal/quoting/infrastructure/faults"
	fxhttp "github.com/aserron/payments-settlement-engine/services/fx-service/internal/quoting/infrastructure/http"
	"github.com/aserron/payments-settlement-engine/services/fx-service/internal/quoting/infrastructure/provider"
)

type systemClock struct{}

func (systemClock) Now() time.Time { return time.Now().UTC() }

func envOrDefault(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func envIntOrDefault(key string, fallback int) int {
	v := os.Getenv(key)
	if v == "" {
		return fallback
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		return fallback
	}
	return n
}

func buildPrimaryProvider() (domain.RateProvider, error) {
	mode := strings.ToLower(strings.TrimSpace(envOrDefault("FX_PRIMARY_PROVIDER", "frankfurter")))
	switch mode {
	case "frankfurter":
		baseURL := envOrDefault("FX_FRANKFURTER_BASE_URL", provider.DefaultFrankfurterBaseURL)
		timeoutMs := envIntOrDefault("FX_FRANKFURTER_TIMEOUT_MS", int(provider.DefaultFrankfurterTimeout/time.Millisecond))
		return provider.NewFrankfurterProvider(baseURL, time.Duration(timeoutMs)*time.Millisecond), nil
	case "mock":
		return provider.NewPrimaryMockProvider(), nil
	default:
		return nil, fmt.Errorf("unsupported FX_PRIMARY_PROVIDER %q (expected frankfurter or mock)", mode)
	}
}

func buildFaultController(rdb *redis.Client) domain.FaultController {
	mode := strings.ToLower(strings.TrimSpace(envOrDefault("FX_FAULT_STORE", "redis")))
	if mode == "memory" {
		return faults.NewMemoryFaultController()
	}
	return faults.NewRedisFaultController(rdb)
}

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	port := envOrDefault("PORT", "8082")
	redisAddr := envOrDefault("REDIS_ADDR", "localhost:6379")
	spreadBps := envIntOrDefault("FX_SPREAD_BPS", 50)
	cacheTTL := time.Duration(envIntOrDefault("FX_CACHE_TTL_SECONDS", 30)) * time.Second

	primaryProvider, err := buildPrimaryProvider()
	if err != nil {
		logger.Error("invalid_configuration", "error", err)
		os.Exit(1)
	}
	fallbackProvider := provider.NewFallbackMockProvider()

	rdb := redis.NewClient(&redis.Options{
		Addr: redisAddr,
	})
	defer func() { _ = rdb.Close() }()

	clock := systemClock{}
	store := cache.NewRedisStore(rdb, clock)
	faultCtrl := buildFaultController(rdb)
	svc := application.NewQuotingService(
		primaryProvider,
		fallbackProvider,
		store,
		store,
		faultCtrl,
		clock,
		spreadBps,
		cacheTTL,
	)

	srv := &http.Server{
		Addr:         ":" + port,
		Handler:      fxhttp.NewRouter(svc, logger, clock),
		ReadTimeout:  10 * time.Second,
		WriteTimeout: 40 * time.Second,
		IdleTimeout:  60 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	go func() {
		logger.Info("listening",
			"service", "fx-service",
			"port", port,
			"redis_addr", redisAddr,
			"primary_provider", primaryProvider.Name(),
			"fallback_provider", fallbackProvider.Name(),
			"spread_bps", spreadBps,
			"cache_ttl_seconds", int(cacheTTL.Seconds()),
		)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			logger.Error("server_error", "error", err)
			os.Exit(1)
		}
	}()

	<-ctx.Done()
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutdownCtx)
}
