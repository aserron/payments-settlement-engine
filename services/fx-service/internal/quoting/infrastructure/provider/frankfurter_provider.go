package provider

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"time"

	"github.com/aserron/payments-settlement-engine/services/fx-service/internal/quoting/domain"
)

const (
	// DefaultFrankfurterBaseURL is the public Frankfurter v1 API origin.
	DefaultFrankfurterBaseURL = "https://api.frankfurter.dev"
	// DefaultFrankfurterTimeout bounds upstream HTTP rate lookups.
	DefaultFrankfurterTimeout = 3 * time.Second
	maxFrankfurterBodyBytes   = 1 << 20
)

// frankfurterSupportedCurrencies lists ISO 4217 codes served by ECB/Frankfurter (/v1/currencies).
var frankfurterSupportedCurrencies = map[string]struct{}{
	"AUD": {},
	"BRL": {},
	"CAD": {},
	"CHF": {},
	"CNY": {},
	"CZK": {},
	"DKK": {},
	"EUR": {},
	"GBP": {},
	"HKD": {},
	"HUF": {},
	"IDR": {},
	"ILS": {},
	"INR": {},
	"ISK": {},
	"JPY": {},
	"KRW": {},
	"MXN": {},
	"MYR": {},
	"NOK": {},
	"NZD": {},
	"PHP": {},
	"PLN": {},
	"RON": {},
	"SEK": {},
	"SGD": {},
	"THB": {},
	"TRY": {},
	"USD": {},
	"ZAR": {},
}

type frankfurterLatestResponse struct {
	Amount json.Number            `json:"amount"`
	Base   string                 `json:"base"`
	Date   string                 `json:"date"`
	Rates  map[string]json.Number `json:"rates"`
}

// FrankfurterRateProvider fetches live reference FX rates from a Frankfurter v1 API endpoint.
type FrankfurterRateProvider struct {
	baseURL string
	client  *http.Client
}

// NewFrankfurterProvider constructs a FrankfurterRateProvider targeting baseURL with a bounded timeout.
func NewFrankfurterProvider(baseURL string, timeout time.Duration) *FrankfurterRateProvider {
	trimmed := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if trimmed == "" {
		trimmed = DefaultFrankfurterBaseURL
	}
	if timeout <= 0 {
		timeout = DefaultFrankfurterTimeout
	}
	return &FrankfurterRateProvider{
		baseURL: trimmed,
		client: &http.Client{
			Timeout: timeout,
		},
	}
}

// Name returns the canonical provider identifier recorded on issued quotes.
func (p *FrankfurterRateProvider) Name() string {
	return "frankfurter"
}

// IsSupported reports whether currency code is published by the ECB/Frankfurter feed.
func (p *FrankfurterRateProvider) IsSupported(code string) bool {
	_, ok := frankfurterSupportedCurrencies[code]
	return ok
}

// BaseURL returns the configured upstream Frankfurter base URL.
func (p *FrankfurterRateProvider) BaseURL() string {
	return p.baseURL
}

// SupportedCurrencies returns the sorted ISO 4217 currencies served by Frankfurter/ECB.
func (p *FrankfurterRateProvider) SupportedCurrencies() []string {
	codes := make([]string, 0, len(frankfurterSupportedCurrencies))
	for code := range frankfurterSupportedCurrencies {
		codes = append(codes, code)
	}
	sort.Strings(codes)
	return codes
}

// FetchRate queries GET /v1/latest?from={from}&to={to} and decodes the rate with json.Number
// directly into an exact 8-decimal FixedDecimal without IEEE-754 float conversion.
func (p *FrankfurterRateProvider) FetchRate(ctx context.Context, from, to string) (domain.FixedDecimal, error) {
	if !p.IsSupported(from) {
		return domain.FixedDecimal{}, fmt.Errorf("%w: %s", domain.ErrUnsupportedCurrencyPair, from)
	}
	if !p.IsSupported(to) {
		return domain.FixedDecimal{}, fmt.Errorf("%w: %s", domain.ErrUnsupportedCurrencyPair, to)
	}
	if from == to {
		return domain.ParseFixedDecimal("1.00000000")
	}

	endpoint := fmt.Sprintf("%s/v1/latest?from=%s&to=%s", p.baseURL, url.QueryEscape(from), url.QueryEscape(to))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return domain.FixedDecimal{}, fmt.Errorf("build frankfurter request: %w", err)
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "pse-fx-service/1.0")

	resp, err := p.client.Do(req)
	if err != nil {
		return domain.FixedDecimal{}, fmt.Errorf("frankfurter request failed: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusUnprocessableEntity {
		return domain.FixedDecimal{}, fmt.Errorf("%w: frankfurter HTTP %d for %s/%s", domain.ErrUnsupportedCurrencyPair, resp.StatusCode, from, to)
	}
	if resp.StatusCode != http.StatusOK {
		return domain.FixedDecimal{}, fmt.Errorf("frankfurter upstream HTTP %d", resp.StatusCode)
	}

	var payload frankfurterLatestResponse
	dec := json.NewDecoder(io.LimitReader(resp.Body, maxFrankfurterBodyBytes))
	dec.UseNumber()
	if err := dec.Decode(&payload); err != nil {
		return domain.FixedDecimal{}, fmt.Errorf("decode frankfurter response: %w", err)
	}
	if payload.Base != "" && payload.Base != from {
		return domain.FixedDecimal{}, fmt.Errorf("frankfurter base mismatch: got %q, want %q", payload.Base, from)
	}

	rawRate, ok := payload.Rates[to]
	if !ok {
		return domain.FixedDecimal{}, fmt.Errorf("%w: frankfurter response missing rate for %s", domain.ErrUnsupportedCurrencyPair, to)
	}

	rate, err := domain.ParseFixedDecimalRounded(rawRate.String())
	if err != nil {
		return domain.FixedDecimal{}, fmt.Errorf("parse frankfurter rate %q: %w", rawRate.String(), err)
	}
	if !rate.IsPositive() {
		return domain.FixedDecimal{}, fmt.Errorf("frankfurter returned non-positive rate %q for %s/%s", rawRate.String(), from, to)
	}
	return rate, nil
}
