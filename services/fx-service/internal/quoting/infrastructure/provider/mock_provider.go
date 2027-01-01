package provider

import (
	"context"
	"fmt"
	"sort"

	"github.com/aserron/payments-settlement-engine/services/fx-service/internal/quoting/domain"
)

// usdPerUnit tables store deterministic units of each currency per 1 USD.
var primaryUSDAnchor = map[string]string{
	"USD": "1.00000000",
	"EUR": "0.92000000",
	"GBP": "0.79000000",
	"BRL": "5.45000000",
	"MXN": "19.80000000",
	"ARS": "1050.00000000",
	"UYU": "42.50000000",
	"CLP": "955.00000000",
	"COP": "4280.00000000",
	"PEN": "3.75000000",
	"JPY": "152.00000000",
	"CAD": "1.39000000",
	"AUD": "1.52000000",
	"CHF": "0.87000000",
}

var fallbackUSDAnchor = map[string]string{
	"USD": "1.00000000",
	"EUR": "0.92100000",
	"GBP": "0.79100000",
	"BRL": "5.46000000",
	"MXN": "19.82000000",
	"ARS": "1052.00000000",
	"UYU": "42.55000000",
	"CLP": "956.00000000",
	"COP": "4285.00000000",
	"PEN": "3.76000000",
	"JPY": "152.20000000",
	"CAD": "1.39100000",
	"AUD": "1.52200000",
	"CHF": "0.87100000",
}

// MockRateProvider serves deterministic USD-anchored cross rates.
type MockRateProvider struct {
	name    string
	anchors map[string]domain.FixedDecimal
}

// NewPrimaryMockProvider creates the primary deterministic rate provider.
func NewPrimaryMockProvider() *MockRateProvider {
	return newMockProvider("primary-mock", primaryUSDAnchor)
}

// NewFallbackMockProvider creates the fallback deterministic rate provider.
func NewFallbackMockProvider() *MockRateProvider {
	return newMockProvider("fallback-mock", fallbackUSDAnchor)
}

func newMockProvider(name string, table map[string]string) *MockRateProvider {
	anchors := make(map[string]domain.FixedDecimal, len(table))
	for code, raw := range table {
		parsed, err := domain.ParseFixedDecimal(raw)
		if err != nil {
			panic(fmt.Sprintf("invalid anchor rate for %s: %v", code, err))
		}
		anchors[code] = parsed
	}
	return &MockRateProvider{name: name, anchors: anchors}
}

func (p *MockRateProvider) Name() string {
	return p.name
}

func (p *MockRateProvider) IsSupported(code string) bool {
	_, ok := p.anchors[code]
	return ok
}

// SupportedCurrencies returns the sorted ISO 4217 currency catalog configured for this mock provider.
func (p *MockRateProvider) SupportedCurrencies() []string {
	codes := make([]string, 0, len(p.anchors))
	for code := range p.anchors {
		codes = append(codes, code)
	}
	sort.Strings(codes)
	return codes
}

func (p *MockRateProvider) FetchRate(_ context.Context, from, to string) (domain.FixedDecimal, error) {
	fromPerUSD, ok := p.anchors[from]
	if !ok {
		return domain.FixedDecimal{}, fmt.Errorf("%w: %s", domain.ErrUnsupportedCurrencyPair, from)
	}
	toPerUSD, ok := p.anchors[to]
	if !ok {
		return domain.FixedDecimal{}, fmt.Errorf("%w: %s", domain.ErrUnsupportedCurrencyPair, to)
	}
	return domain.ComputeCrossRate(fromPerUSD, toPerUSD)
}
