package provider_test

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/aserron/payments-settlement-engine/services/fx-service/internal/quoting/domain"
	"github.com/aserron/payments-settlement-engine/services/fx-service/internal/quoting/infrastructure/provider"
)

func TestFrankfurterProviderSuccessAndRounding(t *testing.T) {
	var hits atomic.Int64
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		if r.URL.Path != "/v1/latest" {
			t.Fatalf("unexpected path: %s", r.URL.Path)
		}
		from := r.URL.Query().Get("from")
		to := r.URL.Query().Get("to")
		w.Header().Set("Content-Type", "application/json")
		switch from + "->" + to {
		case "USD->EUR":
			_, _ = w.Write([]byte(`{"amount":1.0,"base":"USD","date":"2026-12-31","rates":{"EUR":0.94473}}`))
		case "IDR->USD":
			// 9 fractional digits -> HALF_EVEN rounds 0.000053989 to 0.00005399
			_, _ = w.Write([]byte(`{"amount":1.0,"base":"IDR","date":"2026-12-31","rates":{"USD":0.000053989}}`))
		default:
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"message":"not found"}`))
		}
	}))
	defer srv.Close()

	p := provider.NewFrankfurterProvider(srv.URL, 2*time.Second)
	if p.Name() != "frankfurter" {
		t.Fatalf("Name() = %q, want frankfurter", p.Name())
	}
	if !p.IsSupported("USD") || !p.IsSupported("CNY") || p.IsSupported("UYU") {
		t.Fatalf("unexpected IsSupported matrix")
	}

	rate, err := p.FetchRate(context.Background(), "USD", "EUR")
	if err != nil {
		t.Fatalf("USD->EUR error: %v", err)
	}
	if rate.Format() != "0.94473000" {
		t.Fatalf("USD->EUR = %s, want 0.94473000", rate.Format())
	}

	smallRate, err := p.FetchRate(context.Background(), "IDR", "USD")
	if err != nil {
		t.Fatalf("IDR->USD error: %v", err)
	}
	if smallRate.Format() != "0.00005399" {
		t.Fatalf("IDR->USD = %s, want 0.00005399", smallRate.Format())
	}

	// Same currency should bypass external HTTP call.
	hitsBefore := hits.Load()
	identityRate, err := p.FetchRate(context.Background(), "EUR", "EUR")
	if err != nil {
		t.Fatalf("EUR->EUR error: %v", err)
	}
	if identityRate.Format() != "1.00000000" {
		t.Fatalf("EUR->EUR = %s, want 1.00000000", identityRate.Format())
	}
	if hits.Load() != hitsBefore {
		t.Fatalf("expected identity lookup not to hit upstream HTTP server")
	}

	// Unsupported LatAm currency should return ErrUnsupportedCurrencyPair without HTTP hit.
	_, err = p.FetchRate(context.Background(), "USD", "UYU")
	if !errors.Is(err, domain.ErrUnsupportedCurrencyPair) {
		t.Fatalf("USD->UYU err = %v, want ErrUnsupportedCurrencyPair", err)
	}
	if hits.Load() != hitsBefore {
		t.Fatalf("expected unsupported local check not to hit upstream HTTP server")
	}
}

func TestFrankfurterProviderErrorsAndTimeouts(t *testing.T) {
	t.Run("upstream 500 error", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(http.StatusInternalServerError)
		}))
		defer srv.Close()

		p := provider.NewFrankfurterProvider(srv.URL, time.Second)
		_, err := p.FetchRate(context.Background(), "USD", "EUR")
		if err == nil || errors.Is(err, domain.ErrUnsupportedCurrencyPair) {
			t.Fatalf("expected transient error, got %v", err)
		}
	})

	t.Run("upstream 404 unsupported pair", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"message":"not found"}`))
		}))
		defer srv.Close()

		p := provider.NewFrankfurterProvider(srv.URL, time.Second)
		_, err := p.FetchRate(context.Background(), "USD", "EUR")
		if !errors.Is(err, domain.ErrUnsupportedCurrencyPair) {
			t.Fatalf("expected ErrUnsupportedCurrencyPair, got %v", err)
		}
	})

	t.Run("upstream timeout", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			time.Sleep(150 * time.Millisecond)
			_, _ = w.Write([]byte(`{"amount":1.0,"base":"USD","date":"2026-12-31","rates":{"EUR":0.94}}`))
		}))
		defer srv.Close()

		p := provider.NewFrankfurterProvider(srv.URL, 40*time.Millisecond)
		_, err := p.FetchRate(context.Background(), "USD", "EUR")
		if err == nil {
			t.Fatal("expected timeout error, got nil")
		}
	})

	t.Run("zero or malformed rate", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			_, _ = w.Write([]byte(`{"amount":1.0,"base":"USD","date":"2026-12-31","rates":{"EUR":0}}`))
		}))
		defer srv.Close()

		p := provider.NewFrankfurterProvider(srv.URL, time.Second)
		if _, err := p.FetchRate(context.Background(), "USD", "EUR"); err == nil {
			t.Fatal("expected error for zero rate, got nil")
		}
	})
}
