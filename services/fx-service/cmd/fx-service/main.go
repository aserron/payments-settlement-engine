package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"github.com/redis/go-redis/v9"

	"github.com/aserron/payments-settlement-engine/services/fx-service/internal/quoting/application"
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

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	port := envOrDefault("PORT", "8082")
	redisAddr := envOrDefault("REDIS_ADDR", "localhost:6379")
	spreadBps := envIntOrDefault("FX_SPREAD_BPS", 50)
	cacheTTL := time.Duration(envIntOrDefault("FX_CACHE_TTL_SECONDS", 30)) * time.Second

	rdb := redis.NewClient(&redis.Options{
		Addr: redisAddr,
	})
	defer func() { _ = rdb.Close() }()

	clock := systemClock{}
	store := cache.NewRedisStore(rdb, clock)
	faultCtrl := faults.NewMemoryFaultController()
	svc := application.NewQuotingService(
		provider.NewPrimaryMockProvider(),
		provider.NewFallbackMockProvider(),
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
		logger.Info("listening", "service", "fx-service", "port", port, "redis_addr", redisAddr, "spread_bps", spreadBps, "cache_ttl_seconds", int(cacheTTL.Seconds()))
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
