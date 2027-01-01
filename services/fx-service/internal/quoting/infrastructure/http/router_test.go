package http_test

import (
	"bytes"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/aserron/payments-settlement-engine/services/fx-service/internal/quoting/application"
	"github.com/aserron/payments-settlement-engine/services/fx-service/internal/quoting/domain"
	"github.com/aserron/payments-settlement-engine/services/fx-service/internal/quoting/infrastructure/cache"
	"github.com/aserron/payments-settlement-engine/services/fx-service/internal/quoting/infrastructure/faults"
	fxhttp "github.com/aserron/payments-settlement-engine/services/fx-service/internal/quoting/infrastructure/http"
	"github.com/aserron/payments-settlement-engine/services/fx-service/internal/quoting/infrastructure/provider"
)

type fixedClock struct{ now time.Time }

func (c fixedClock) Now() time.Time { return c.now }

func newTestRouter() http.Handler {
	clock := fixedClock{now: time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC)}
	store := cache.NewMemoryStore(clock)
	fc := faults.NewMemoryFaultController()
	svc := application.NewQuotingService(
		provider.NewPrimaryMockProvider(),
		provider.NewFallbackMockProvider(),
		store,
		store,
		fc,
		clock,
		50,
		30*time.Second,
	)
	logger := slog.New(slog.NewJSONHandler(io.Discard, nil))
	return fxhttp.NewRouter(svc, logger, clock)
}

func assertProblemDetails(t *testing.T, res *http.Response, wantStatus int) {
	t.Helper()
	if res.StatusCode != wantStatus {
		t.Fatalf("status = %d, want %d", res.StatusCode, wantStatus)
	}
	if ct := res.Header.Get("Content-Type"); !strings.Contains(ct, "application/problem+json") {
		t.Fatalf("Content-Type = %q, want application/problem+json", ct)
	}
	var pd fxhttp.ProblemDetails
	if err := json.NewDecoder(res.Body).Decode(&pd); err != nil {
		t.Fatalf("decode ProblemDetails: %v", err)
	}
	if pd.Status != wantStatus || pd.Type == "" || pd.Title == "" {
		t.Fatalf("invalid ProblemDetails payload: %+v", pd)
	}
}

func TestFxHttpEndpointsAndFaultHooks(t *testing.T) {
	ts := httptest.NewServer(newTestRouter())
	defer ts.Close()

	// Health check.
	res, err := http.Get(ts.URL + "/health")
	if err != nil {
		t.Fatal(err)
	}
	if res.StatusCode != http.StatusOK {
		t.Fatalf("GET /health status = %d, want 200", res.StatusCode)
	}
	res.Body.Close()

	// Obtain quote EUR -> USD.
	res, err = http.Get(ts.URL + "/v1/fx/quote?from=EUR&to=USD")
	if err != nil {
		t.Fatal(err)
	}
	if res.StatusCode != http.StatusOK {
		t.Fatalf("GET /v1/fx/quote status = %d, want 200", res.StatusCode)
	}
	var q1 domain.FxQuote
	if err := json.NewDecoder(res.Body).Decode(&q1); err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if q1.Provider != "primary-mock" || q1.SpreadBps != 50 {
		t.Fatalf("unexpected quote: %+v", q1)
	}

	// Snapshot lookup.
	res, err = http.Get(ts.URL + "/v1/fx/quotes/" + q1.QuoteID)
	if err != nil {
		t.Fatal(err)
	}
	if res.StatusCode != http.StatusOK {
		t.Fatalf("GET snapshot status = %d, want 200", res.StatusCode)
	}
	res.Body.Close()

	// Missing snapshot -> 404 RFC 9457.
	res, err = http.Get(ts.URL + "/v1/fx/quotes/fxq_missing")
	if err != nil {
		t.Fatal(err)
	}
	assertProblemDetails(t, res, http.StatusNotFound)
	res.Body.Close()

	// Invalid currency syntax -> 400 RFC 9457.
	res, err = http.Get(ts.URL + "/v1/fx/quote?from=eur&to=USD")
	if err != nil {
		t.Fatal(err)
	}
	assertProblemDetails(t, res, http.StatusBadRequest)
	res.Body.Close()

	// Unsupported pair -> 422 RFC 9457.
	res, err = http.Get(ts.URL + "/v1/fx/quote?from=ZZZ&to=USD")
	if err != nil {
		t.Fatal(err)
	}
	assertProblemDetails(t, res, http.StatusUnprocessableEntity)
	res.Body.Close()

	// Flush cache -> 204, rates empty, snapshot survives.
	req, _ := http.NewRequest(http.MethodDelete, ts.URL+"/v1/fx/admin/cache", nil)
	res, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	if res.StatusCode != http.StatusNoContent {
		t.Fatalf("DELETE cache status = %d, want 204", res.StatusCode)
	}
	res.Body.Close()

	res, err = http.Get(ts.URL + "/v1/fx/rates")
	if err != nil {
		t.Fatal(err)
	}
	var rateList domain.FxRateList
	if err := json.NewDecoder(res.Body).Decode(&rateList); err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if len(rateList.Rates) != 0 {
		t.Fatalf("expected 0 cached rates after flush, got %d", len(rateList.Rates))
	}

	res, err = http.Get(ts.URL + "/v1/fx/quotes/" + q1.QuoteID)
	if err != nil {
		t.Fatal(err)
	}
	if res.StatusCode != http.StatusOK {
		t.Fatalf("snapshot lost after flush: status = %d", res.StatusCode)
	}
	res.Body.Close()

	// Missing required fault fields -> 400 RFC 9457.
	req, _ = http.NewRequest(http.MethodPut, ts.URL+"/v1/fx/admin/faults", bytes.NewBufferString(`{"outage_enabled":true}`))
	res, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	assertProblemDetails(t, res, http.StatusBadRequest)
	res.Body.Close()

	// Enable primary_failover -> fallback-mock serves quote.
	req, _ = http.NewRequest(http.MethodPut, ts.URL+"/v1/fx/admin/faults", bytes.NewBufferString(`{"outage_enabled":false,"latency_ms":0,"primary_failover":true}`))
	res, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	if res.StatusCode != http.StatusOK {
		t.Fatalf("PUT faults status = %d, want 200", res.StatusCode)
	}
	res.Body.Close()

	res, err = http.Get(ts.URL + "/v1/fx/quote?from=GBP&to=USD")
	if err != nil {
		t.Fatal(err)
	}
	var qFailover domain.FxQuote
	if err := json.NewDecoder(res.Body).Decode(&qFailover); err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if qFailover.Provider != "fallback-mock" {
		t.Fatalf("expected fallback-mock, got %q", qFailover.Provider)
	}

	// Enable outage -> fail fast 503 RFC 9457.
	req, _ = http.NewRequest(http.MethodPut, ts.URL+"/v1/fx/admin/faults", bytes.NewBufferString(`{"outage_enabled":true,"latency_ms":0,"primary_failover":false}`))
	res, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()

	res, err = http.Get(ts.URL + "/v1/fx/quote?from=EUR&to=USD")
	if err != nil {
		t.Fatal(err)
	}
	assertProblemDetails(t, res, http.StatusServiceUnavailable)
	res.Body.Close()
}

func TestFxHttpWithFrankfurterPrimaryAndFallback(t *testing.T) {
	var failUpstream atomic.Bool
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if failUpstream.Load() {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		from := r.URL.Query().Get("from")
		to := r.URL.Query().Get("to")
		if from == "USD" && to == "EUR" {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"amount":1.0,"base":"USD","date":"2026-12-31","rates":{"EUR":0.94473}}`))
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer upstream.Close()

	clock := fixedClock{now: time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC)}
	store := cache.NewMemoryStore(clock)
	fc := faults.NewMemoryFaultController()
	svc := application.NewQuotingService(
		provider.NewFrankfurterProvider(upstream.URL, 2*time.Second),
		provider.NewFallbackMockProvider(),
		store,
		store,
		fc,
		clock,
		50,
		30*time.Second,
	)
	ts := httptest.NewServer(fxhttp.NewRouter(svc, slog.New(slog.NewJSONHandler(io.Discard, nil)), clock))
	defer ts.Close()

	// 1. Live-style Frankfurter quote for USD -> EUR.
	res, err := http.Get(ts.URL + "/v1/fx/quote?from=USD&to=EUR")
	if err != nil {
		t.Fatal(err)
	}
	var qLive domain.FxQuote
	if err := json.NewDecoder(res.Body).Decode(&qLive); err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if qLive.Provider != "frankfurter" || qLive.BaseRate != "0.94473000" {
		t.Fatalf("unexpected frankfurter quote: %+v", qLive)
	}

	// 2. Pair absent from Frankfurter (USD -> UYU) automatically uses fallback-mock.
	res, err = http.Get(ts.URL + "/v1/fx/quote?from=USD&to=UYU")
	if err != nil {
		t.Fatal(err)
	}
	var qFallbackCurrency domain.FxQuote
	if err := json.NewDecoder(res.Body).Decode(&qFallbackCurrency); err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if qFallbackCurrency.Provider != "fallback-mock" {
		t.Fatalf("expected fallback-mock for USD/UYU, got %+v", qFallbackCurrency)
	}

	// 3. Upstream HTTP 502 triggers fallback-mock for USD -> GBP and persists snapshot.
	failUpstream.Store(true)
	res, err = http.Get(ts.URL + "/v1/fx/quote?from=USD&to=GBP")
	if err != nil {
		t.Fatal(err)
	}
	var qUpstreamDown domain.FxQuote
	if err := json.NewDecoder(res.Body).Decode(&qUpstreamDown); err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if qUpstreamDown.Provider != "fallback-mock" {
		t.Fatalf("expected fallback-mock on upstream 502, got %+v", qUpstreamDown)
	}

	snapRes, err := http.Get(ts.URL + "/v1/fx/quotes/" + qUpstreamDown.QuoteID)
	if err != nil {
		t.Fatal(err)
	}
	if snapRes.StatusCode != http.StatusOK {
		t.Fatalf("snapshot GET status = %d, want 200", snapRes.StatusCode)
	}
	snapRes.Body.Close()

	// 4. Stats endpoint reports live provider metadata, counters, and cached rates.
	statsRes, err := http.Get(ts.URL + "/v1/fx/stats")
	if err != nil {
		t.Fatal(err)
	}
	if statsRes.StatusCode != http.StatusOK {
		t.Fatalf("GET /v1/fx/stats status = %d, want 200", statsRes.StatusCode)
	}
	var stats domain.FxServiceStats
	if err := json.NewDecoder(statsRes.Body).Decode(&stats); err != nil {
		t.Fatal(err)
	}
	statsRes.Body.Close()
	if stats.PrimaryProvider != "frankfurter" || stats.FallbackProvider != "fallback-mock" {
		t.Fatalf("unexpected provider metadata in stats: %+v", stats)
	}
	if stats.Counters.TotalRequests != 3 || stats.Counters.PrimarySuccesses != 1 || stats.Counters.FallbackUses != 2 {
		t.Fatalf("unexpected counters in stats: %+v", stats.Counters)
	}
	if stats.CachedPairs != 3 || len(stats.Rates) != 3 {
		t.Fatalf("expected 3 cached pairs, got %d (%d rates)", stats.CachedPairs, len(stats.Rates))
	}
	if len(stats.PrimaryCurrencies) == 0 || len(stats.FallbackCurrencies) == 0 {
		t.Fatalf("expected non-empty supported currency lists")
	}
}
