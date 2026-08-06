;;; my-t3.el --- T3 Code control surface -*- lexical-binding: t; -*-

(require 'button)
(require 'subr-x)

(defgroup my-t3 nil
  "Control the pinned T3 backend from Emacs."
  :group 'tools)

(defcustom my-t3-command
  (expand-file-name "bin/t3-pinned" user-emacs-directory)
  "Path to the repository-pinned T3 launcher."
  :type 'file)

(defcustom my-t3-url "http://127.0.0.1:3773"
  "Local T3 backend URL."
  :type 'string)

(defvar my-t3-process nil)

(define-derived-mode my-t3-dashboard-mode special-mode "T3"
  "Major mode for the T3 Code dashboard.")

;;;###autoload
(defun my-t3-dashboard ()
  "Open the custom T3 backend dashboard."
  (interactive)
  (let ((buffer (get-buffer-create "*T3 Code*")))
    (with-current-buffer buffer
      (my-t3-dashboard-mode)
      (let ((inhibit-read-only t))
        (erase-buffer)
        (insert (propertize "T3 Code\n" 'face '(:height 1.5 :weight bold)))
        (insert "Pinned backend: " my-t3-command "\n")
        (insert "Local endpoint: " my-t3-url "\n")
        (insert "Status: "
                (if (process-live-p my-t3-process) "running" "stopped") "\n\n")
        (my-t3--button "Start backend" #'my-t3-start)
        (insert "   ")
        (my-t3--button "Stop backend" #'my-t3-stop)
        (insert "   ")
        (my-t3--button "Open web client" #'my-t3-open)
        (insert "   ")
        (my-t3--button "Pair device" #'my-t3-pair)
        (insert "\n\n")
        (my-t3--button "Open backend log" #'my-t3-open-log)
        (insert "   ")
        (my-t3--button "Refresh" #'my-t3-dashboard)
        (insert "\n\nThe official desktop/mobile clients and this Emacs control surface use the same backend.\n")))
    (pop-to-buffer buffer)))

;;;###autoload
(defun my-t3-start ()
  "Start the repository-pinned T3 backend on loopback."
  (interactive)
  (unless (file-executable-p my-t3-command)
    (user-error "T3 is not built; run bootstrap.sh workstation"))
  (if (process-live-p my-t3-process)
      (message "T3 is already running")
    (let ((buffer (get-buffer-create "*T3 Code Log*")))
      (setq my-t3-process
            (make-process
             :name "t3-code"
             :buffer buffer
             :command (list my-t3-command "serve" "--host" "127.0.0.1" "--port" "3773")
             :connection-type 'pipe
             :noquery t
             :sentinel (lambda (_process _event)
                         (when (get-buffer "*T3 Code*")
                           (with-current-buffer "*T3 Code*"
                             (my-t3-dashboard))))))
      (message "Starting T3 Code; use M-x my-t3-open-log for pairing details")
      (run-at-time 0.5 nil #'my-t3-dashboard))))

;;;###autoload
(defun my-t3-stop ()
  "Stop the T3 backend started by this Emacs session."
  (interactive)
  (if (process-live-p my-t3-process)
      (progn (interrupt-process my-t3-process)
             (message "Stopping T3 Code"))
    (message "No Emacs-managed T3 process is running"))
  (run-at-time 0.2 nil #'my-t3-dashboard))

;;;###autoload
(defun my-t3-open ()
  "Open the local T3 web client."
  (interactive)
  (browse-url my-t3-url))

;;;###autoload
(defun my-t3-pair ()
  "Mint and display a T3 pairing token for another client."
  (interactive)
  (let ((buffer (get-buffer-create "*T3 Pairing*")))
    (with-current-buffer buffer
      (let ((inhibit-read-only t))
        (erase-buffer)
        (let ((status (process-file my-t3-command nil buffer t "pair")))
          (unless (zerop status)
            (insert (format "\nPairing command exited with status %s." status))))
        (special-mode)))
    (pop-to-buffer buffer)))

(defun my-t3-open-log ()
  "Open the pinned T3 backend process log."
  (interactive)
  (pop-to-buffer (get-buffer-create "*T3 Code Log*")))

(defun my-t3--button (label action)
  (insert-text-button label 'action (lambda (_) (call-interactively action))
                      'follow-link t 'face 'link))

(global-set-key (kbd "C-c t") #'my-t3-dashboard)

(provide 'my-t3)
;;; my-t3.el ends here
