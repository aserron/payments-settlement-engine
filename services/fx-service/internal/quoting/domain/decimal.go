package domain

import (
	"errors"
	"fmt"
	"math/big"
	"regexp"
	"strings"
)

const (
	// ScaleDigits is the fixed number of fractional digits used for FX rates.
	ScaleDigits = 8
	// ScaleFactor is 10^8.
	ScaleFactor int64 = 100_000_000
	// MaxSpreadBps is the inclusive upper bound for spread in basis points (100%).
	MaxSpreadBps = 10_000
)

var (
	decimalPattern = regexp.MustCompile(`^[0-9]+(\.[0-9]{1,8})?$`)
	scaleBig       = big.NewInt(ScaleFactor)
	bpsDenom       = big.NewInt(MaxSpreadBps)
)

// FixedDecimal represents a non-negative fixed-scale (8 fractional digits) decimal
// backed by an arbitrary-precision integer to avoid IEEE-754 floating-point drift.
type FixedDecimal struct {
	scaled *big.Int
}

// ParseFixedDecimal parses a non-negative decimal string with up to 8 fractional digits.
func ParseFixedDecimal(raw string) (FixedDecimal, error) {
	if !decimalPattern.MatchString(raw) {
		return FixedDecimal{}, fmt.Errorf("invalid fixed-scale decimal %q", raw)
	}

	parts := strings.SplitN(raw, ".", 2)
	intPart := parts[0]
	fracPart := ""
	if len(parts) == 2 {
		fracPart = parts[1]
	}
	for len(fracPart) < ScaleDigits {
		fracPart += "0"
	}

	combined := intPart + fracPart
	val, ok := new(big.Int).SetString(combined, 10)
	if !ok {
		return FixedDecimal{}, fmt.Errorf("cannot parse fixed-scale decimal %q", raw)
	}
	return FixedDecimal{scaled: val}, nil
}

// Format renders the decimal with exactly 8 fractional digits.
func (d FixedDecimal) Format() string {
	if d.scaled == nil {
		return "0.00000000"
	}
	s := d.scaled.String()
	if len(s) <= ScaleDigits {
		return "0." + strings.Repeat("0", ScaleDigits-len(s)) + s
	}
	split := len(s) - ScaleDigits
	return s[:split] + "." + s[split:]
}

// divRoundHalfEven divides num by denom (both non-negative, denom > 0)
// using deterministic round-half-to-even (banker's rounding).
func divRoundHalfEven(num, denom *big.Int) *big.Int {
	q, r := new(big.Int).QuoRem(num, denom, new(big.Int))
	if r.Sign() == 0 {
		return q
	}
	twiceR := new(big.Int).Lsh(r, 1)
	cmp := twiceR.Cmp(denom)
	if cmp > 0 || (cmp == 0 && q.Bit(0) == 1) {
		return new(big.Int).Add(q, big.NewInt(1))
	}
	return q
}

// ApplySpreadBps returns round_half_even(base * (10000 - spreadBps) / 10000).
func ApplySpreadBps(base FixedDecimal, spreadBps int) (FixedDecimal, error) {
	if base.scaled == nil {
		return FixedDecimal{}, errors.New("base decimal is uninitialized")
	}
	if spreadBps < 0 || spreadBps > MaxSpreadBps {
		return FixedDecimal{}, fmt.Errorf("spread_bps %d out of range [0, %d]", spreadBps, MaxSpreadBps)
	}
	multiplier := big.NewInt(int64(MaxSpreadBps - spreadBps))
	num := new(big.Int).Mul(base.scaled, multiplier)
	return FixedDecimal{scaled: divRoundHalfEven(num, bpsDenom)}, nil
}

// ComputeCrossRate computes round_half_even((toPerUSD / fromPerUSD) * 10^8)
// using exact integer division.
func ComputeCrossRate(fromPerUSD, toPerUSD FixedDecimal) (FixedDecimal, error) {
	if fromPerUSD.scaled == nil || fromPerUSD.scaled.Sign() <= 0 {
		return FixedDecimal{}, errors.New("fromPerUSD must be strictly positive")
	}
	if toPerUSD.scaled == nil || toPerUSD.scaled.Sign() <= 0 {
		return FixedDecimal{}, errors.New("toPerUSD must be strictly positive")
	}
	num := new(big.Int).Mul(toPerUSD.scaled, scaleBig)
	return FixedDecimal{scaled: divRoundHalfEven(num, fromPerUSD.scaled)}, nil
}
