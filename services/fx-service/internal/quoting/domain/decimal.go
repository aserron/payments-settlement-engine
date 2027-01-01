package domain

import (
	"errors"
	"fmt"
	"math/big"
	"regexp"
	"strconv"
	"strings"
)

const (
	// ScaleDigits is the fixed number of fractional digits used for FX rates.
	ScaleDigits = 8
	// ScaleFactor is 10^8.
	ScaleFactor int64 = 100_000_000
	// MaxSpreadBps is the inclusive upper bound for spread in basis points (100%).
	MaxSpreadBps = 10_000
	// maxDecimalExponentMagnitude bounds exponent scaling to prevent oversized allocations.
	maxDecimalExponentMagnitude = 100
)

var (
	decimalPattern        = regexp.MustCompile(`^[0-9]+(\.[0-9]{1,8})?$`)
	generalDecimalPattern = regexp.MustCompile(`^([0-9]+)(?:\.([0-9]+))?(?:[eE]([+-]?[0-9]+))?$`)
	scaleBig              = big.NewInt(ScaleFactor)
	bpsDenom              = big.NewInt(MaxSpreadBps)
	tenBig                = big.NewInt(10)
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

// ParseFixedDecimalRounded parses an arbitrary non-negative decimal or scientific-notation
// string (such as an upstream JSON number with >8 fractional digits) into an exact 8-decimal
// FixedDecimal using deterministic HALF_EVEN rounding without IEEE-754 floats.
func ParseFixedDecimalRounded(raw string) (FixedDecimal, error) {
	trimmed := strings.TrimSpace(raw)
	matches := generalDecimalPattern.FindStringSubmatch(trimmed)
	if matches == nil {
		return FixedDecimal{}, fmt.Errorf("invalid decimal %q", raw)
	}

	intPart := matches[1]
	fracPart := matches[2]
	expPart := matches[3]

	if len(intPart)+len(fracPart) > maxDecimalExponentMagnitude {
		return FixedDecimal{}, fmt.Errorf("decimal mantissa too long: %q", raw)
	}

	exp := 0
	if expPart != "" {
		parsedExp, err := strconv.Atoi(expPart)
		if err != nil || parsedExp < -maxDecimalExponentMagnitude || parsedExp > maxDecimalExponentMagnitude {
			return FixedDecimal{}, fmt.Errorf("decimal exponent out of range: %q", raw)
		}
		exp = parsedExp
	}

	mantissa, ok := new(big.Int).SetString(intPart+fracPart, 10)
	if !ok {
		return FixedDecimal{}, fmt.Errorf("cannot parse decimal %q", raw)
	}

	shift := exp - len(fracPart) + ScaleDigits
	if shift >= 0 {
		factor := new(big.Int).Exp(tenBig, big.NewInt(int64(shift)), nil)
		return FixedDecimal{scaled: new(big.Int).Mul(mantissa, factor)}, nil
	}

	denom := new(big.Int).Exp(tenBig, big.NewInt(int64(-shift)), nil)
	return FixedDecimal{scaled: divRoundHalfEven(mantissa, denom)}, nil
}

// IsPositive reports whether the decimal is strictly greater than zero.
func (d FixedDecimal) IsPositive() bool {
	return d.scaled != nil && d.scaled.Sign() > 0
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
