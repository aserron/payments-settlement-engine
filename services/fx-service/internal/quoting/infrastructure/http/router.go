package http

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"

	"github.com/aserron/payments-settlement-engine/services/fx-service/internal/quoting/application"
	"github.com/aserron/payments-settlement-engine/services/fx-service/internal/quoting/domain"
)

// Server wraps the Chi HTTP router and quoting application service.
type Server struct {
	service *application.QuotingService
	logger  *slog.Logger
	clock   domain.Clock
}

// NewRouter builds a Chi router exposing all endpoints from contracts/fx.openapi.yaml.
func NewRouter(service *application.QuotingService, logger *slog.Logger, clock domain.Clock) http.Handler {
	s := &Server{service: service, logger: logger, clock: clock}
	r := chi.NewRouter()
	r.Use(middleware.RequestID)
	r.Use(middleware.Recoverer)
	r.Use(s.loggingMiddleware)

	r.Get("/health", s.handleHealth)
	r.Get("/v1/fx/quote", s.handleGetQuote)
	r.Get("/v1/fx/quotes/{quote_id}", s.handleGetQuoteSnapshot)
	r.Get("/v1/fx/rates", s.handleListRates)
	r.Get("/v1/fx/stats", s.handleGetStats)
	r.Delete("/v1/fx/admin/cache", s.handleFlushCache)
	r.Put("/v1/fx/admin/faults", s.handleConfigureFaults)

	return r
}

func (s *Server) loggingMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ww := middleware.NewWrapResponseWriter(w, r.ProtoMajor)
		start := time.Now()
		next.ServeHTTP(ww, r)
		s.logger.Info("http_request",
			"service", "fx-service",
			"request_id", middleware.GetReqID(r.Context()),
			"method", r.Method,
			"path", r.URL.RequestURI(),
			"status", ww.Status(),
			"duration_ms", time.Since(start).Milliseconds(),
		)
	})
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	if err := s.service.Ping(r.Context()); err != nil {
		writeProblem(w, r, http.StatusServiceUnavailable, "service-unavailable", "Service Unavailable", "REDIS_UNAVAILABLE", "Redis cache is unreachable.")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{
		"status":    "ok",
		"service":   "fx-service",
		"timestamp": s.clock.Now().UTC().Format(time.RFC3339),
	})
}

func (s *Server) handleGetQuote(w http.ResponseWriter, r *http.Request) {
	from := r.URL.Query().Get("from")
	to := r.URL.Query().Get("to")
	quote, err := s.service.GetQuote(r.Context(), from, to)
	if err != nil {
		s.writeDomainError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, quote)
}

func (s *Server) handleGetQuoteSnapshot(w http.ResponseWriter, r *http.Request) {
	quoteID := chi.URLParam(r, "quote_id")
	quote, err := s.service.GetQuoteSnapshot(r.Context(), quoteID)
	if err != nil {
		s.writeDomainError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, quote)
}

func (s *Server) handleListRates(w http.ResponseWriter, r *http.Request) {
	rates, err := s.service.ListRates(r.Context())
	if err != nil {
		s.writeDomainError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, rates)
}

func (s *Server) handleGetStats(w http.ResponseWriter, r *http.Request) {
	stats, err := s.service.GetStats(r.Context())
	if err != nil {
		s.writeDomainError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, stats)
}

func (s *Server) handleFlushCache(w http.ResponseWriter, r *http.Request) {
	if err := s.service.FlushCache(r.Context()); err != nil {
		writeProblem(w, r, http.StatusInternalServerError, "internal-error", "Internal Server Error", "CACHE_FLUSH_FAILED", err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type faultConfigPayload struct {
	OutageEnabled   *bool `json:"outage_enabled"`
	LatencyMs       *int  `json:"latency_ms"`
	PrimaryFailover *bool `json:"primary_failover"`
}

func (s *Server) handleConfigureFaults(w http.ResponseWriter, r *http.Request) {
	var payload faultConfigPayload
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(&payload); err != nil && !errors.Is(err, io.EOF) {
		writeProblem(w, r, http.StatusBadRequest, "bad-request", "Bad Request", "MALFORMED_JSON", "Invalid fault configuration payload.")
		return
	}
	if payload.OutageEnabled == nil || payload.LatencyMs == nil || payload.PrimaryFailover == nil {
		writeProblem(w, r, http.StatusBadRequest, "bad-request", "Bad Request", "MISSING_REQUIRED_FIELD", "Fields outage_enabled, latency_ms, and primary_failover are required.")
		return
	}
	cfg, err := s.service.ConfigureFaults(r.Context(), domain.FaultConfig{
		OutageEnabled:   *payload.OutageEnabled,
		LatencyMs:       *payload.LatencyMs,
		PrimaryFailover: *payload.PrimaryFailover,
	})
	if err != nil {
		s.writeDomainError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, cfg)
}

func (s *Server) writeDomainError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, domain.ErrInvalidCurrencyParam), errors.Is(err, domain.ErrInvalidFaultConfig):
		writeProblem(w, r, http.StatusBadRequest, "bad-request", "Bad Request", "BAD_REQUEST", err.Error())
	case errors.Is(err, domain.ErrUnsupportedCurrencyPair):
		writeProblem(w, r, http.StatusUnprocessableEntity, "unsupported-currency-pair", "Unprocessable Entity", "UNSUPPORTED_CURRENCY_PAIR", err.Error())
	case errors.Is(err, domain.ErrQuoteNotFound):
		writeProblem(w, r, http.StatusNotFound, "quote-not-found", "Quote Not Found", "QUOTE_NOT_FOUND", err.Error())
	case errors.Is(err, domain.ErrServiceUnavailable):
		writeProblem(w, r, http.StatusServiceUnavailable, "service-unavailable", "Service Unavailable", "FX_UNAVAILABLE", err.Error())
	default:
		writeProblem(w, r, http.StatusInternalServerError, "internal-error", "Internal Server Error", "INTERNAL_ERROR", "An unexpected internal error occurred.")
	}
}
