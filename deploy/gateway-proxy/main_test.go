package main

import (
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math/big"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestInferenceRequiresIdentityAndReplacesCredentials(t *testing.T) {
	var gotAuth, gotIdentity string
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		gotIdentity = r.Header.Get(tailscaleLoginHeader)
		w.WriteHeader(http.StatusNoContent)
	}))
	defer upstream.Close()

	handler := mustHandler(t, config{
		mode: "inference", upstreamURL: mustURL(t, upstream.URL), upstreamToken: "server-held-inference-key",
		tailscaleLogins: []string{"owner@example.com"}, tailscaleCapability: "example.com/cap/ai-gateway",
	})

	unauthorized := httptest.NewRecorder()
	handler.ServeHTTP(unauthorized, httptest.NewRequest(http.MethodGet, "/v1/models", nil))
	if unauthorized.Code != http.StatusForbidden {
		t.Fatalf("unauthorized status = %d, want 403", unauthorized.Code)
	}

	request := httptest.NewRequest(http.MethodGet, "/v1/models", nil)
	request.Header.Set(tailscaleLoginHeader, "owner@example.com")
	request.Header.Set("Authorization", "Bearer attacker-controlled")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusNoContent {
		t.Fatalf("authorized status = %d, want 204", response.Code)
	}
	if gotAuth != "Bearer server-held-inference-key" {
		t.Fatalf("upstream Authorization = %q", gotAuth)
	}
	if gotIdentity != "" {
		t.Fatalf("Tailscale identity leaked upstream: %q", gotIdentity)
	}
}

func TestInferenceAcceptsGrantedCapabilityButNeverManagement(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) }))
	defer upstream.Close()
	handler := mustHandler(t, config{
		mode: "inference", upstreamURL: mustURL(t, upstream.URL), upstreamToken: "secret",
		tailscaleCapability: "example.com/cap/ai-gateway",
	})

	request := httptest.NewRequest(http.MethodPost, "/v1/responses", strings.NewReader("{}"))
	request.Header.Set(tailscaleCapabilitiesHead, `{"example.com/cap/ai-gateway":[{"src":["*"]}]}`)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusNoContent {
		t.Fatalf("capability status = %d, want 204", response.Code)
	}

	management := httptest.NewRequest(http.MethodGet, "/v0/management/config", nil)
	management.Header.Set(tailscaleCapabilitiesHead, `{"example.com/cap/ai-gateway":[{}]}`)
	blocked := httptest.NewRecorder()
	handler.ServeHTTP(blocked, management)
	if blocked.Code != http.StatusNotFound {
		t.Fatalf("management status = %d, want 404", blocked.Code)
	}
}

func TestManagementValidatesAccessJWTAndEmail(t *testing.T) {
	privateKey, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	kid := "test-key"
	jwksServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(jwks{Keys: []jwk{{
			Alg: "RS256", Kid: kid, Kty: "RSA",
			N: base64.RawURLEncoding.EncodeToString(privateKey.N.Bytes()),
			E: base64.RawURLEncoding.EncodeToString(big.NewInt(int64(privateKey.E)).Bytes()),
		}}})
	}))
	defer jwksServer.Close()

	var gotAuth, gotJWT string
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		gotJWT = r.Header.Get(cloudflareJWTHeader)
		w.WriteHeader(http.StatusNoContent)
	}))
	defer upstream.Close()

	cfg := config{
		mode: "management", upstreamURL: mustURL(t, upstream.URL), upstreamToken: "server-held-management-key",
		cloudflareTeamDomain: "https://team.cloudflareaccess.com", cloudflareAudience: "app-aud",
		cloudflareEmails: []string{"owner@example.com"}, cloudflareJWKSURL: jwksServer.URL,
	}
	handler := mustHandler(t, cfg)

	missing := httptest.NewRecorder()
	handler.ServeHTTP(missing, httptest.NewRequest(http.MethodGet, "/v0/management/config", nil))
	if missing.Code != http.StatusForbidden {
		t.Fatalf("missing token status = %d, want 403", missing.Code)
	}

	wrongEmail := signedJWT(t, privateKey, kid, claims{
		Audience: "app-aud", Email: "intruder@example.com", Expires: time.Now().Add(time.Hour).Unix(),
		Issuer: cfg.cloudflareTeamDomain,
	})
	deniedRequest := httptest.NewRequest(http.MethodGet, "/v0/management/config", nil)
	deniedRequest.Header.Set(cloudflareJWTHeader, wrongEmail)
	denied := httptest.NewRecorder()
	handler.ServeHTTP(denied, deniedRequest)
	if denied.Code != http.StatusForbidden {
		t.Fatalf("wrong email status = %d, want 403", denied.Code)
	}

	validToken := signedJWT(t, privateKey, kid, claims{
		Audience: []string{"app-aud"}, Email: "owner@example.com", Expires: time.Now().Add(time.Hour).Unix(),
		Issuer: cfg.cloudflareTeamDomain,
	})
	allowedRequest := httptest.NewRequest(http.MethodGet, "/v0/management/config", nil)
	allowedRequest.Header.Set(cloudflareJWTHeader, validToken)
	allowedRequest.Header.Set("Authorization", "Bearer browser-dummy")
	allowed := httptest.NewRecorder()
	handler.ServeHTTP(allowed, allowedRequest)
	if allowed.Code != http.StatusNoContent {
		t.Fatalf("valid token status = %d, want 204", allowed.Code)
	}
	if gotAuth != "Bearer server-held-management-key" || gotJWT != "" {
		t.Fatalf("upstream headers auth=%q JWT=%q", gotAuth, gotJWT)
	}
}

func TestManagementRejectsInferenceRoutes(t *testing.T) {
	if !isManagementPath("/management.html") || !isManagementPath("/v0/management/config") || isManagementPath("/v1/responses") {
		t.Fatal("management path allowlist is incorrect")
	}
}

func mustHandler(t *testing.T, cfg config) http.Handler {
	t.Helper()
	handler, err := newHandler(cfg)
	if err != nil {
		t.Fatal(err)
	}
	return handler
}

func mustURL(t *testing.T, value string) *url.URL {
	t.Helper()
	parsed, err := url.Parse(value)
	if err != nil {
		t.Fatal(err)
	}
	return parsed
}

func signedJWT(t *testing.T, key *rsa.PrivateKey, kid string, payload claims) string {
	t.Helper()
	header := map[string]string{"alg": "RS256", "kid": kid, "typ": "JWT"}
	parts := []string{encodePart(t, header), encodePart(t, payload)}
	digest := sha256.Sum256([]byte(strings.Join(parts, ".")))
	signature, err := rsa.SignPKCS1v15(rand.Reader, key, crypto.SHA256, digest[:])
	if err != nil {
		t.Fatal(err)
	}
	return fmt.Sprintf("%s.%s", strings.Join(parts, "."), base64.RawURLEncoding.EncodeToString(signature))
}

func encodePart(t *testing.T, value any) string {
	t.Helper()
	encoded, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	return base64.RawURLEncoding.EncodeToString(encoded)
}
