package domain

import "errors"

var (
	// ErrInvalidCurrencyParam maps to HTTP 400 Bad Request.
	ErrInvalidCurrencyParam = errors.New("invalid currency parameter")
	// ErrUnsupportedCurrencyPair maps to HTTP 422 Unprocessable Entity.
	ErrUnsupportedCurrencyPair = errors.New("unsupported currency pair")
	// ErrQuoteNotFound maps to HTTP 404 Not Found.
	ErrQuoteNotFound = errors.New("fx quote snapshot not found")
	// ErrServiceUnavailable maps to HTTP 503 Service Unavailable.
	ErrServiceUnavailable = errors.New("fx providers unavailable")
	// ErrInvalidFaultConfig maps to HTTP 400 Bad Request.
	ErrInvalidFaultConfig = errors.New("invalid fault configuration")
)
