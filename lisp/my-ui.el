;;; my-ui.el --- Fonts, navigation, files, and windows -*- lexical-binding: t; -*-

;;; Code:

(defun my-apply-font (&optional frame)
  "Apply JetBrains Mono to graphical FRAME."
  (with-selected-frame (or frame (selected-frame))
    (when (display-graphic-p)
      (set-face-attribute 'default nil :family "JetBrains Mono" :height 130)
      (set-face-attribute 'fixed-pitch nil :family "JetBrains Mono" :height 1.0))))

(add-hook 'after-make-frame-functions #'my-apply-font)
(add-hook 'emacs-startup-hook #'my-apply-font)

(use-package ef-themes
  :demand t
  :config
  (load-theme 'ef-trio-dark t))

(use-package nerd-icons
  :if (display-graphic-p))

(use-package doom-modeline
  :hook (after-init . doom-modeline-mode)
  :custom
  (doom-modeline-height 28)
  (doom-modeline-buffer-file-name-style 'truncate-with-project))

(use-package which-key
  :straight nil
  :config
  (which-key-mode 1))

(use-package ace-window
  :bind (("M-o" . ace-window)))

(use-package winner
  :straight nil
  :config
  (winner-mode 1))

(use-package windmove
  :straight nil
  :bind (("C-c w <left>" . windmove-left)
         ("C-c w <right>" . windmove-right)
         ("C-c w <up>" . windmove-up)
         ("C-c w <down>" . windmove-down)))

(defun my-split-right-and-focus ()
  "Split the selected window right and focus the new window."
  (interactive)
  (select-window (split-window-right)))

(defun my-split-below-and-focus ()
  "Split the selected window below and focus the new window."
  (interactive)
  (select-window (split-window-below)))

(keymap-global-set "C-c w v" #'my-split-right-and-focus)
(keymap-global-set "C-c w s" #'my-split-below-and-focus)
(keymap-global-set "C-c w d" #'delete-window)
(keymap-global-set "C-c w o" #'delete-other-windows)
(keymap-global-set "C-c w u" #'winner-undo)
(keymap-global-set "C-c w r" #'winner-redo)

(tab-bar-mode 1)
(setq tab-bar-new-button-show nil
      tab-bar-close-button-show nil)
(keymap-global-set "C-c w t" #'tab-new)
(keymap-global-set "C-c w n" #'tab-next)
(keymap-global-set "C-c w p" #'tab-previous)

(use-package treemacs
  :bind (("<f8>" . treemacs)
         ("C-c e" . treemacs-select-window))
  :custom
  (treemacs-width 34)
  (treemacs-follow-after-init t)
  (treemacs-is-never-other-window t)
  :config
  (treemacs-follow-mode 1)
  (treemacs-filewatch-mode 1)
  (treemacs-project-follow-mode 1))

(use-package treemacs-magit
  :after (treemacs magit))

(use-package nerd-icons-dired
  :if (display-graphic-p)
  :hook (dired-mode . nerd-icons-dired-mode))

(use-package dired
  :straight nil
  :bind (("C-x C-j" . dired-jump))
  :custom
  (dired-dwim-target t)
  (dired-kill-when-opening-new-dired-buffer t)
  (dired-listing-switches "-alh"))

(setq display-buffer-alist
      '(((or (derived-mode . compilation-mode)
             (buffer-name . "*compilation*"))
         (display-buffer-reuse-window display-buffer-at-bottom)
         (window-height . 0.30))
        ((or (derived-mode . help-mode)
             (derived-mode . helpful-mode))
         (display-buffer-reuse-window display-buffer-in-side-window)
         (side . right)
         (window-width . 0.40))))

(provide 'my-ui)
;;; my-ui.el ends here
