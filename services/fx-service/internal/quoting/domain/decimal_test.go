package domain_test

import (
	"regexp"
	"testing"

	"github.com/aserron/payments-settlement-engine/services/fx-service/internal/quoting/domain"
)

var fixedScalePattern = regexp.MustCompile(`^[0-9]+(\.[0-9]{1,8})?$`)

func TestParseAndFormatFixedDecimal(t *testing.T) {
	cases := []struct {
		input string
		want  string
	}{
		{"1", "1.00000000"},
		{"1.08425", "1.08425000"},
		{"42.12345678", "42.12345678"},
		{"0.00000001", "0.00000001"},
	}

	for _, tc := range cases {
		d, err := domain.ParseFixedDecimal(tc.input)
		if err != nil {
			t.Fatalf("ParseFixedDecimal(%q) unexpected error: %v", tc.input, err)
		}
		got := d.Format()
		if got != tc.want {
			t.Fatalf("ParseFixedDecimal(%q).Format() = %q, want %q", tc.input, got, tc.want)
		}
		if !fixedScalePattern.MatchString(got) {
			t.Fatalf("Format() = %q does not match OpenAPI FixedScaleDecimal pattern", got)
		}
	}

	for _, invalid := range []string{"", "-1.0", "1.123456789", "abc", "1."} {
		if _, err := domain.ParseFixedDecimal(invalid); err == nil {
			t.Fatalf("ParseFixedDecimal(%q) expected error, got nil", invalid)
		}
	}
}

func TestApplySpreadBpsHalfEvenRounding(t *testing.T) {
	base, err := domain.ParseFixedDecimal("1.00000005")
	if err != nil {
		t.Fatal(err)
	}
	// Exact .5 tie cases at the 8th decimal place:
	// 1.00000005 * (10000 - 5000) / 10000 = 0.500000025 -> rounds HALF_EVEN to 0.50000002 (even)
	evenTie, err := domain.ApplySpreadBps(base, 5000)
	if err != nil {
		t.Fatal(err)
	}
	if evenTie.Format() != "0.50000002" {
		t.Fatalf("half-even tie (2.5 -> 2): got %s, want 0.50000002", evenTie.Format())
	}

	base2, err := domain.ParseFixedDecimal("1.00000007")
	if err != nil {
		t.Fatal(err)
	}
	// 1.00000007 * (10000 - 5000) / 10000 = 0.500000035 -> rounds HALF_EVEN to 0.50000004 (even)
	oddTie, err := domain.ApplySpreadBps(base2, 5000)
	if err != nil {
		t.Fatal(err)
	}
	if oddTie.Format() != "0.50000004" {
		t.Fatalf("half-even tie (3.5 -> 4): got %s, want 0.50000004", oddTie.Format())
	}

	standardBase, err := domain.ParseFixedDecimal("1.08425000")
	if err != nil {
		t.Fatal(err)
	}
	effective, err := domain.ApplySpreadBps(standardBase, 50)
	if err != nil {
		t.Fatal(err)
	}
	// 1.08425000 * 0.995 = 1.07882875
	if effective.Format() != "1.07882875" {
		t.Fatalf("standard spread 50bps: got %s, want 1.07882875", effective.Format())
	}

	if _, err := domain.ApplySpreadBps(standardBase, -1); err == nil {
		t.Fatal("expected error for negative spread_bps")
	}
	if _, err := domain.ApplySpreadBps(standardBase, 10001); err == nil {
		t.Fatal("expected error for spread_bps > 10000")
	}
}

func TestComputeCrossRate(t *testing.T) {
	eurPerUSD, err := domain.ParseFixedDecimal("0.92000000")
	if err != nil {
		t.Fatal(err)
	}
	usdPerUSD, err := domain.ParseFixedDecimal("1.00000000")
	if err != nil {
		t.Fatal(err)
	}

	rate, err := domain.ComputeCrossRate(eurPerUSD, usdPerUSD)
	if err != nil {
		t.Fatal(err)
	}
	// 1 / 0.92 = 1.086956521739... -> 1.08695652
	if rate.Format() != "1.08695652" {
		t.Fatalf("ComputeCrossRate(EUR->USD) = %s, want 1.08695652", rate.Format())
	}
}

func TestParseFixedDecimalRounded(t *testing.T) {
	cases := []struct {
		input string
		want  string
	}{
		{"0.94473", "0.94473000"},
		{"18522", "18522.00000000"},
		{"0.000053989", "0.00005399"},
		{"0.000053985", "0.00005398"}, // HALF_EVEN tie to even (8)
		{"0.000053975", "0.00005398"}, // HALF_EVEN tie to even (8)
		{"5.3989e-5", "0.00005399"},
		{"1.25e2", "125.00000000"},
	}

	for _, tc := range cases {
		d, err := domain.ParseFixedDecimalRounded(tc.input)
		if err != nil {
			t.Fatalf("ParseFixedDecimalRounded(%q) unexpected error: %v", tc.input, err)
		}
		if got := d.Format(); got != tc.want {
			t.Fatalf("ParseFixedDecimalRounded(%q) = %s, want %s", tc.input, got, tc.want)
		}
		if !fixedScalePattern.MatchString(d.Format()) {
			t.Fatalf("Format() = %q does not match OpenAPI FixedScaleDecimal pattern", d.Format())
		}
	}

	for _, invalid := range []string{"", "-0.5", "abc", "1.", "NaN", "1e200"} {
		if _, err := domain.ParseFixedDecimalRounded(invalid); err == nil {
			t.Fatalf("ParseFixedDecimalRounded(%q) expected error, got nil", invalid)
		}
	}
}
