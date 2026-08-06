package main

import (
	"context"
	"crypto"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"log"
	"math/big"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"slices"
	"strings"
	"sync"
	"time"
)

const (
	tailscaleLoginHeader      = "Tailscale-User-Login"
	tailscaleCapabilitiesHead = "Tailscale-App-Capabilities"
	cloudflareJWTHeader       = "Cf-Access-Jwt-Assertion"
)

type config struct {
	mode                 string
	listenAddr           string
	upstreamURL          *url.URL
	upstreamToken        string
	tailscaleLogins      []string
	tailscaleCapability  string
	cloudflareTeamDomain string
	cloudflareAudience   string
	cloudflareEmails     []string
	cloudflareJWKSURL    string
}

type claims struct {
	Audience  any    `json:"aud"`
	Email     string `json:"email"`
	Expires   int64  `json:"exp"`
	Issuer    string `json:"iss"`
	NotBefore int64  `json:"nbf"`
}

type jwks struct {
	Keys []jwk `json:"keys"`
}

type jwk struct {
	Alg string   `json:"alg"`
	E   string   `json:"e"`
	Kid string   `json:"kid"`
	Kty string   `json:"kty"`
	N   string   `json:"n"`
	X5C []string `json:"x5c"`
}

type tokenVerifier struct {
	issuer   string
	audience string
	jwksURL  string
	client   *http.Client

	mu      sync.Mutex
	keys    map[string]*rsa.PublicKey
	expires time.Time
}

func main() {
	cfg, err := loadConfig()
	if err != nil {
		log.Fatal(err)
	}

	handler, err := newHandler(cfg)
	if err != nil {
		log.Fatal(err)
	}

	server := &http.Server{
		Addr:              cfg.listenAddr,
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       90 * time.Second,
	}
	log.Printf("gateway identity proxy mode=%s listening=%s upstream=%s", cfg.mode, cfg.listenAddr, cfg.upstreamURL.Redacted())
	log.Fatal(server.ListenAndServe())
}

func loadConfig() (config, error) {
	mode := strings.ToLower(strings.TrimSpace(os.Getenv("GATEWAY_MODE")))
	if mode != "inference" && mode != "management" {
		return config{}, errors.New("GATEWAY_MODE must be inference or management")
	}

	rawUpstream := envOr("CLIPROXY_UPSTREAM", "http://127.0.0.1:8317")
	upstream, err := url.Parse(rawUpstream)
	if err != nil || upstream.Scheme == "" || upstream.Host == "" {
		return config{}, fmt.Errorf("invalid CLIPROXY_UPSTREAM %q", rawUpstream)
	}

	cfg := config{
		mode:                 mode,
		listenAddr:           envOr("LISTEN_ADDR", "127.0.0.1:8080"),
		upstreamURL:          upstream,
		upstreamToken:        strings.TrimSpace(os.Getenv("CLIPROXY_UPSTREAM_TOKEN")),
		tailscaleLogins:      splitCSV(os.Getenv("TAILSCALE_ALLOWED_LOGINS")),
		tailscaleCapability:  strings.TrimSpace(os.Getenv("TAILSCALE_REQUIRED_CAPABILITY")),
		cloudflareTeamDomain: strings.TrimRight(strings.TrimSpace(os.Getenv("CLOUDFLARE_TEAM_DOMAIN")), "/"),
		cloudflareAudience:   strings.TrimSpace(os.Getenv("CLOUDFLARE_ACCESS_AUD")),
		cloudflareEmails:     splitCSV(os.Getenv("CLOUDFLARE_ALLOWED_EMAILS")),
		cloudflareJWKSURL:    strings.TrimSpace(os.Getenv("CLOUDFLARE_JWKS_URL")),
	}

	if cfg.upstreamToken == "" {
		return config{}, errors.New("CLIPROXY_UPSTREAM_TOKEN is required")
	}
	if mode == "inference" && len(cfg.tailscaleLogins) == 0 && cfg.tailscaleCapability == "" {
		return config{}, errors.New("set TAILSCALE_ALLOWED_LOGINS or TAILSCALE_REQUIRED_CAPABILITY")
	}
	if mode == "management" {
		if cfg.cloudflareTeamDomain == "" || cfg.cloudflareAudience == "" || len(cfg.cloudflareEmails) == 0 {
			return config{}, errors.New("management mode requires CLOUDFLARE_TEAM_DOMAIN, CLOUDFLARE_ACCESS_AUD, and CLOUDFLARE_ALLOWED_EMAILS")
		}
		if cfg.cloudflareJWKSURL == "" {
			cfg.cloudflareJWKSURL = cfg.cloudflareTeamDomain + "/cdn-cgi/access/certs"
		}
	}
	return cfg, nil
}

func newHandler(cfg config) (http.Handler, error) {
	proxy := httputil.NewSingleHostReverseProxy(cfg.upstreamURL)
	proxy.ErrorHandler = func(w http.ResponseWriter, _ *http.Request, err error) {
		log.Printf("upstream error: %v", err)
		http.Error(w, "gateway upstream unavailable", http.StatusBadGateway)
	}
	originalDirector := proxy.Director
	proxy.Director = func(r *http.Request) {
		originalDirector(r)
		stripIdentityHeaders(r.Header)
		r.Header.Del("X-Management-Key")
		r.Header.Set("Authorization", "Bearer "+cfg.upstreamToken)
	}

	var verifier *tokenVerifier
	if cfg.mode == "management" {
		verifier = &tokenVerifier{
			issuer: cfg.cloudflareTeamDomain, audience: cfg.cloudflareAudience,
			jwksURL: cfg.cloudflareJWKSURL, client: &http.Client{Timeout: 10 * time.Second},
		}
	}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/healthz" {
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
			_, _ = io.WriteString(w, "ok\n")
			return
		}

		if cfg.mode == "inference" {
			if isManagementPath(r.URL.Path) {
				http.Error(w, "management routes are not exposed on the inference listener", http.StatusNotFound)
				return
			}
			if !tailscaleAuthorized(r, cfg) {
				http.Error(w, "Tailnet identity is not authorized", http.StatusForbidden)
				return
			}
		} else {
			if r.URL.Path == "/" {
				http.Redirect(w, r, "/management.html", http.StatusTemporaryRedirect)
				return
			}
			if !isManagementPath(r.URL.Path) {
				http.Error(w, "inference routes are not exposed on the management listener", http.StatusNotFound)
				return
			}
			verified, err := verifier.verify(r.Context(), r.Header.Get(cloudflareJWTHeader), time.Now())
			if err != nil || !containsFold(cfg.cloudflareEmails, verified.Email) {
				http.Error(w, "Cloudflare Access identity is not authorized", http.StatusForbidden)
				return
			}
		}

		proxy.ServeHTTP(w, r)
	}), nil
}

func tailscaleAuthorized(r *http.Request, cfg config) bool {
	if containsFold(cfg.tailscaleLogins, strings.TrimSpace(r.Header.Get(tailscaleLoginHeader))) {
		return true
	}
	if cfg.tailscaleCapability == "" {
		return false
	}
	var caps map[string][]json.RawMessage
	if err := json.Unmarshal([]byte(r.Header.Get(tailscaleCapabilitiesHead)), &caps); err != nil {
		return false
	}
	values, ok := caps[cfg.tailscaleCapability]
	return ok && len(values) > 0
}

func isManagementPath(path string) bool {
	return path == "/management.html" || path == "/v0/management" ||
		strings.HasPrefix(path, "/v0/management/") ||
		strings.HasPrefix(path, "/v0/resource/plugins/")
}

func stripIdentityHeaders(header http.Header) {
	for name := range header {
		lower := strings.ToLower(name)
		if strings.HasPrefix(lower, "tailscale-") || strings.HasPrefix(lower, "cf-access-") || lower == "cf-authorization" {
			header.Del(name)
		}
	}
}

func (v *tokenVerifier) verify(ctx context.Context, raw string, now time.Time) (claims, error) {
	parts := strings.Split(raw, ".")
	if len(parts) != 3 {
		return claims{}, errors.New("malformed JWT")
	}
	var header struct {
		Alg string `json:"alg"`
		Kid string `json:"kid"`
	}
	if err := decodeJWTPart(parts[0], &header); err != nil || header.Alg != "RS256" || header.Kid == "" {
		return claims{}, errors.New("unsupported JWT header")
	}
	var payload claims
	if err := decodeJWTPart(parts[1], &payload); err != nil {
		return claims{}, errors.New("invalid JWT claims")
	}
	if payload.Issuer != v.issuer || !audienceContains(payload.Audience, v.audience) {
		return claims{}, errors.New("invalid JWT issuer or audience")
	}
	if payload.Expires == 0 || !now.Before(time.Unix(payload.Expires, 0)) || (payload.NotBefore != 0 && now.Before(time.Unix(payload.NotBefore, 0))) {
		return claims{}, errors.New("expired or not-yet-valid JWT")
	}
	key, err := v.key(ctx, header.Kid, now)
	if err != nil {
		return claims{}, err
	}
	sig, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil {
		return claims{}, errors.New("invalid JWT signature encoding")
	}
	digest := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	if err := rsa.VerifyPKCS1v15(key, crypto.SHA256, digest[:], sig); err != nil {
		return claims{}, errors.New("invalid JWT signature")
	}
	return payload, nil
}

func (v *tokenVerifier) key(ctx context.Context, kid string, now time.Time) (*rsa.PublicKey, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if now.Before(v.expires) {
		if key := v.keys[kid]; key != nil {
			return key, nil
		}
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, v.jwksURL, nil)
	if err != nil {
		return nil, err
	}
	resp, err := v.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("fetch Access signing keys: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("fetch Access signing keys: HTTP %d", resp.StatusCode)
	}
	limited := io.LimitReader(resp.Body, 1<<20)
	var set jwks
	if err := json.NewDecoder(limited).Decode(&set); err != nil {
		return nil, fmt.Errorf("decode Access signing keys: %w", err)
	}
	parsed := make(map[string]*rsa.PublicKey)
	for _, candidate := range set.Keys {
		if candidate.Kid == "" || (candidate.Alg != "" && candidate.Alg != "RS256") {
			continue
		}
		if key, err := rsaKey(candidate); err == nil {
			parsed[candidate.Kid] = key
		}
	}
	v.keys, v.expires = parsed, now.Add(time.Hour)
	if key := parsed[kid]; key != nil {
		return key, nil
	}
	return nil, errors.New("Access signing key not found")
}

func rsaKey(value jwk) (*rsa.PublicKey, error) {
	if len(value.X5C) > 0 {
		der, err := base64.StdEncoding.DecodeString(value.X5C[0])
		if err == nil {
			cert, certErr := x509.ParseCertificate(der)
			if certErr == nil {
				if key, ok := cert.PublicKey.(*rsa.PublicKey); ok {
					return key, nil
				}
			}
		}
		if block, _ := pem.Decode([]byte(value.X5C[0])); block != nil {
			if key, err := x509.ParsePKIXPublicKey(block.Bytes); err == nil {
				if rsaPublic, ok := key.(*rsa.PublicKey); ok {
					return rsaPublic, nil
				}
			}
		}
	}
	nBytes, err := base64.RawURLEncoding.DecodeString(value.N)
	if err != nil {
		return nil, err
	}
	eBytes, err := base64.RawURLEncoding.DecodeString(value.E)
	if err != nil || len(eBytes) == 0 || len(eBytes) > 4 {
		return nil, errors.New("invalid RSA exponent")
	}
	e := 0
	for _, b := range eBytes {
		e = e<<8 | int(b)
	}
	if e < 3 {
		return nil, errors.New("invalid RSA public key")
	}
	return &rsa.PublicKey{N: new(big.Int).SetBytes(nBytes), E: e}, nil
}

func decodeJWTPart(part string, destination any) error {
	data, err := base64.RawURLEncoding.DecodeString(part)
	if err != nil {
		return err
	}
	return json.Unmarshal(data, destination)
}

func audienceContains(value any, wanted string) bool {
	switch typed := value.(type) {
	case string:
		return typed == wanted
	case []any:
		return slices.ContainsFunc(typed, func(item any) bool { text, ok := item.(string); return ok && text == wanted })
	default:
		return false
	}
}

func containsFold(values []string, wanted string) bool {
	return wanted != "" && slices.ContainsFunc(values, func(value string) bool { return strings.EqualFold(value, wanted) })
}

func splitCSV(value string) []string {
	var result []string
	for _, item := range strings.Split(value, ",") {
		if item = strings.TrimSpace(item); item != "" {
			result = append(result, item)
		}
	}
	return result
}

func envOr(name, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(name)); value != "" {
		return value
	}
	return fallback
}
