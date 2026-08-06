;;; my-cliproxy.el --- CLIProxyAPI control surface -*- lexical-binding: t; -*-

(require 'button)
(require 'json)
(require 'subr-x)
(require 'url)

(defgroup my-cliproxy nil
  "Identity-aware CLIProxyAPI access."
  :group 'tools)

(defcustom my-cliproxy-base-url (or (getenv "CLIPROXY_URL") "")
  "Tailnet HTTPS URL for the inference listener, without /v1."
  :type 'string)

(defcustom my-cliproxy-management-url (or (getenv "CLIPROXY_MANAGEMENT_URL") "")
  "Cloudflare Access URL for the management UI."
  :type 'string)

(define-derived-mode my-cliproxy-mode special-mode "CLIProxy"
  "Major mode for the CLIProxyAPI dashboard.")

;;;###autoload
(defun my-cliproxy-dashboard ()
  "Show gateway endpoints and available routed models."
  (interactive)
  (let ((buffer (get-buffer-create "*CLIProxyAPI*")))
    (with-current-buffer buffer
      (my-cliproxy-mode)
      (let ((inhibit-read-only t))
        (erase-buffer)
        (insert (propertize "CLIProxyAPI\n" 'face '(:height 1.5 :weight bold)))
        (insert "Inference: " (if (string-empty-p my-cliproxy-base-url)
                                  "not configured" my-cliproxy-base-url) "\n")
        (insert "Management: " (if (string-empty-p my-cliproxy-management-url)
                                   "not configured" my-cliproxy-management-url) "\n\n")
        (insert-text-button "Refresh models" 'action (lambda (_) (my-cliproxy-refresh-models))
                            'follow-link t 'face 'link)
        (insert "   ")
        (insert-text-button "Open management (Cloudflare OAuth)"
                            'action (lambda (_) (my-cliproxy-open-management))
                            'follow-link t 'face 'link)
        (insert "\n\nProvider credentials remain on the home gateway; this client sends no provider key.\n")))
    (pop-to-buffer buffer)))

(defun my-cliproxy-refresh-models ()
  "Fetch `/v1/models' through the Tailnet identity route."
  (interactive)
  (when (string-empty-p my-cliproxy-base-url)
    (user-error "Set CLIPROXY_URL or customize my-cliproxy-base-url"))
  (let* ((url-request-extra-headers nil)
         (url (concat (string-remove-suffix "/" my-cliproxy-base-url) "/v1/models"))
         (response (url-retrieve-synchronously url t t 15)))
    (unless response
      (user-error "Gateway did not respond"))
    (unwind-protect
        (with-current-buffer response
          (goto-char (point-min))
          (unless (re-search-forward "^HTTP/[^ ]+ 200" (line-end-position) t)
            (user-error "Gateway returned %s" (buffer-substring-no-properties
                                                (line-beginning-position) (line-end-position))))
          (re-search-forward "\r?\n\r?\n" nil t)
          (let* ((payload (json-parse-buffer :object-type 'alist :array-type 'list))
                 (models (alist-get 'data payload)))
            (with-current-buffer (get-buffer-create "*CLIProxyAPI Models*")
              (let ((inhibit-read-only t))
                (erase-buffer)
                (insert (format "Models routed by %s\n\n" my-cliproxy-base-url))
                (if models
                    (dolist (model models)
                      (insert (format "%-40s %s\n"
                                      (or (alist-get 'id model) "unknown")
                                      (or (alist-get 'owned_by model) ""))))
                  (insert "No provider credentials/models are configured on the gateway yet.\n"))
                (special-mode))
              (pop-to-buffer (current-buffer)))))
      (kill-buffer response))))

(defun my-cliproxy-open-management ()
  "Open the Cloudflare Access-protected management UI in a browser."
  (interactive)
  (when (string-empty-p my-cliproxy-management-url)
    (user-error "Set CLIPROXY_MANAGEMENT_URL or customize my-cliproxy-management-url"))
  (browse-url my-cliproxy-management-url))

(global-set-key (kbd "C-c g") #'my-cliproxy-dashboard)

(provide 'my-cliproxy)
;;; my-cliproxy.el ends here
