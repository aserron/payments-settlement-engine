package http

import (
	"encoding/json"
	"net/http"
)

const errorBaseURI = "https://errors.payments-settlement-engine.local"

// ProblemDetails conforms to RFC 9457 and contracts/common/problem-details.yaml.
type ProblemDetails struct {
	Type     string `json:"type"`
	Title    string `json:"title"`
	Status   int    `json:"status"`
	Detail   string `json:"detail,omitempty"`
	Instance string `json:"instance,omitempty"`
	Code     string `json:"code,omitempty"`
}

func writeProblem(w http.ResponseWriter, r *http.Request, status int, slug, title, code, detail string) {
	w.Header().Set("Content-Type", "application/problem+json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(ProblemDetails{
		Type:     errorBaseURI + "/" + slug,
		Title:    title,
		Status:   status,
		Detail:   detail,
		Instance: r.URL.RequestURI(),
		Code:     code,
	})
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}
