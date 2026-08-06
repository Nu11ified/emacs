;;; my-ide.el --- LSP, build, run, test, and debug flows -*- lexical-binding: t; -*-

;;; Commentary:

;; One command family drives C/C++, Go, TypeScript/JavaScript, Python,
;; Emacs/Common Lisp, and Lua.  Project-local overrides can still be supplied
;; with directory-local variables or the normal compile and Dape interfaces.

;;; Code:

(require 'compile)
(require 'json)
(require 'project)
(require 'seq)
(require 'subr-x)
(require 'treesit)

(setq treesit-language-source-alist
      '((c
         "https://github.com/tree-sitter/tree-sitter-c.git"
         "v0.24.2") ; c9ff62c7ef293ccd6129318f638327dfd6ade7df
        (cpp
         "https://github.com/tree-sitter/tree-sitter-cpp.git"
         "v0.23.4") ; f41e1a044c8a84ea9fa8577fdd2eab92ec96de02
        (go
         "https://github.com/tree-sitter/tree-sitter-go.git"
         "v0.25.0") ; 6048bfc6e5238eaf062c2221bd934489c39fbb61
        (python
         "https://github.com/tree-sitter/tree-sitter-python.git"
         "v0.25.0") ; d326e4cad262cf681656e130960e49dfc04c03ea
        (javascript
         "https://github.com/tree-sitter/tree-sitter-javascript.git"
         "v0.25.0"
         "src")
        (typescript
         "https://github.com/tree-sitter/tree-sitter-typescript.git"
         "v0.23.2"
         "typescript/src")
        (tsx
         "https://github.com/tree-sitter/tree-sitter-typescript.git"
         "v0.23.2"
         "tsx/src")
        (lua
         "https://github.com/tree-sitter-grammars/tree-sitter-lua.git"
         "v0.5.0"
         "src")))

(defconst my-ide-tree-sitter-languages
  '(c cpp go python javascript typescript tsx lua)
  "Tree-sitter grammars required by the IDE.")

(defun my-ide-install-tree-sitter-grammars ()
  "Install missing grammars from the pinned source revisions."
  (interactive)
  (dolist (language my-ide-tree-sitter-languages)
    (unless (treesit-language-available-p language)
      (message "Installing pinned tree-sitter grammar: %s" language)
      (treesit-install-language-grammar language))))

(use-package treesit-auto
  :custom
  (treesit-auto-install nil)
  :config
  (treesit-auto-add-to-auto-mode-alist 'all)
  (global-treesit-auto-mode 1))

(use-package go-mode
  :mode "\\.go\\'")

(use-package typescript-mode
  :mode "\\.ts\\'")

(use-package lua-mode
  :mode "\\.lua\\'")

(use-package sly
  :commands sly
  :mode ("\\.lisp\\'" "\\.cl\\'" "\\.asd\\'"))

(use-package markdown-mode
  :mode (("README\\.md\\'" . gfm-mode)
         ("\\.md\\'" . markdown-mode)))

(use-package yaml-mode
  :mode "\\.ya?ml\\'")

(use-package dockerfile-mode
  :mode "Dockerfile\\'")

(defun my-ide--server-executable ()
  "Return the language server executable appropriate for this buffer."
  (cond
   ((derived-mode-p 'c-mode 'c-ts-mode 'c++-mode 'c++-ts-mode) "clangd")
   ((derived-mode-p 'go-mode 'go-ts-mode) "gopls")
   ((derived-mode-p 'python-mode 'python-ts-mode) "pyright-langserver")
   ((derived-mode-p 'typescript-mode 'typescript-ts-mode 'tsx-ts-mode
                    'js-mode 'js-ts-mode)
    "typescript-language-server")
   ((derived-mode-p 'lua-mode 'lua-ts-mode) "lua-language-server")))

(defun my-ide-eglot-ensure ()
  "Start Eglot when this buffer's configured language server is installed."
  (when-let* ((server (my-ide--server-executable))
              ((executable-find server)))
    (eglot-ensure)))

(defun my-ide-typescript-initialization-options (_server)
  "Return initialization options locating the pinned TypeScript SDK."
  (when-let* ((tsc (executable-find "tsc"))
              (library-directory
               (expand-file-name "../typescript/lib"
                                 (file-name-directory tsc)))
              ((file-directory-p library-directory)))
    `(:tsserver (:path ,library-directory))))

(use-package eglot
  :straight nil
  :hook ((c-mode c-ts-mode c++-mode c++-ts-mode
          go-mode go-ts-mode
          python-mode python-ts-mode
          typescript-mode typescript-ts-mode tsx-ts-mode
          js-mode js-ts-mode
          lua-mode lua-ts-mode)
         . my-ide-eglot-ensure)
  :bind (:map eglot-mode-map
         ("C-c l r" . eglot-rename)
         ("C-c l a" . eglot-code-actions)
         ("C-c l f" . eglot-format-buffer)
         ("C-c l d" . eldoc-doc-buffer)
         ("C-c l s" . xref-find-apropos))
  :custom
  (eglot-autoshutdown t)
  (eglot-events-buffer-size 0)
  :config
  (add-to-list
   'eglot-server-programs
   '((python-mode python-ts-mode) . ("pyright-langserver" "--stdio")))
  (add-to-list
   'eglot-server-programs
   '((lua-mode lua-ts-mode) . ("lua-language-server")))
  (add-to-list
   'eglot-server-programs
   '((typescript-mode typescript-ts-mode tsx-ts-mode js-mode js-ts-mode)
     . ("typescript-language-server" "--stdio"
        :initializationOptions my-ide-typescript-initialization-options))))

(use-package flymake
  :straight nil
  :hook (prog-mode . flymake-mode)
  :bind (:map flymake-mode-map
         ("M-n" . flymake-goto-next-error)
         ("M-p" . flymake-goto-prev-error)
         ("C-c !" . flymake-show-project-diagnostics)))

(use-package apheleia
  :commands (apheleia-format-buffer apheleia-global-mode)
  :config
  (apheleia-global-mode 1))

(defun my-ide--root ()
  "Return the current project root as a directory name."
  (file-name-as-directory (expand-file-name (my-project-root))))

(defun my-ide--file ()
  "Return the current file or signal a user-facing error."
  (or buffer-file-name
      (user-error "This command requires a file-visiting buffer")))

(defun my-ide--relative-file ()
  "Return the current file relative to the project root."
  (file-relative-name (my-ide--file) (my-ide--root)))

(defun my-ide--language ()
  "Return a normalized language symbol for the current buffer."
  (cond
   ((derived-mode-p 'c-mode 'c-ts-mode 'c++-mode 'c++-ts-mode) 'cpp)
   ((derived-mode-p 'go-mode 'go-ts-mode) 'go)
   ((derived-mode-p 'typescript-mode 'typescript-ts-mode 'tsx-ts-mode
                    'js-mode 'js-ts-mode)
    'typescript)
   ((derived-mode-p 'python-mode 'python-ts-mode) 'python)
   ((derived-mode-p 'emacs-lisp-mode) 'elisp)
   ((derived-mode-p 'lisp-mode) 'lisp)
   ((derived-mode-p 'lua-mode 'lua-ts-mode) 'lua)
   (t (user-error "No IDE flow is configured for %s" major-mode))))

(defun my-ide--npm-has-script-p (name)
  "Return non-nil when package.json defines script NAME."
  (let ((package-file (expand-file-name "package.json" (my-ide--root))))
    (when (file-readable-p package-file)
      (with-temp-buffer
        (insert-file-contents package-file)
        (let* ((document (json-parse-buffer :object-type 'hash-table))
               (scripts (gethash "scripts" document)))
          (and (hash-table-p scripts) (gethash name scripts)))))))

(defun my-ide--python-command ()
  "Return an installed Python command."
  (or (executable-find "python3")
      (executable-find "python")
      "python3"))

(defun my-ide--command (action)
  "Return a shell command for ACTION in the current language."
  (let ((language (my-ide--language))
        (file (shell-quote-argument (my-ide--relative-file))))
    (pcase (list language action)
      (`(cpp configure)
       "cmake -S . -B build -DCMAKE_BUILD_TYPE=Debug -DCMAKE_EXPORT_COMPILE_COMMANDS=ON")
      (`(cpp build) "cmake --build build -j")
      (`(cpp test) "ctest --test-dir build --output-on-failure")
      (`(go configure) "go mod download")
      (`(go build) "go build ./...")
      (`(go test) "go test ./...")
      (`(go run) "go run .")
      (`(typescript configure) "npm install")
      (`(typescript build)
       (if (my-ide--npm-has-script-p "build") "npm run build" "npx tsc --noEmit"))
      (`(typescript test)
       (if (my-ide--npm-has-script-p "test") "npm test" "npm test -- --run"))
      (`(typescript run)
       (if (my-ide--npm-has-script-p "dev")
           "npm run dev"
         (format "npx tsx %s" file)))
      (`(python configure)
       (cond
        ((file-readable-p (expand-file-name "requirements.txt" (my-ide--root)))
         (format "%s -m pip install -r requirements.txt"
                 (shell-quote-argument (my-ide--python-command))))
        ((file-readable-p (expand-file-name "pyproject.toml" (my-ide--root)))
         (format "%s -m pip install -e ."
                 (shell-quote-argument (my-ide--python-command))))
        (t (user-error "No requirements.txt or pyproject.toml found"))))
      (`(python build)
       (format "%s -m compileall ."
               (shell-quote-argument (my-ide--python-command))))
      (`(python test)
       (format "%s -m pytest"
               (shell-quote-argument (my-ide--python-command))))
      (`(python run)
       (format "%s %s" (shell-quote-argument (my-ide--python-command)) file))
      (`(elisp build)
       (format "emacs --batch -Q -f batch-byte-compile %s" file))
      (`(elisp test)
       (format "emacs --batch -Q -l %s -f ert-run-tests-batch-and-exit" file))
      (`(elisp run) (format "emacs --batch -Q -l %s" file))
      (`(lisp build) (format "sbcl --non-interactive --load %s" file))
      (`(lisp test) (format "sbcl --script %s" file))
      (`(lisp run) (format "sbcl --script %s" file))
      (`(lua configure) "luarocks install --only-deps *.rockspec")
      (`(lua build) (format "luac -p %s" file))
      (`(lua test)
       (if (or (file-directory-p (expand-file-name "spec" (my-ide--root)))
               (file-directory-p (expand-file-name "test" (my-ide--root))))
           "busted"
         (format "lua %s" file)))
      (`(lua run) (format "lua %s" file))
      (_ (user-error "%s is not defined for %s" action language)))))

(defun my-ide--compile-action (action)
  "Run ACTION through `compile' at the project root."
  (let ((default-directory (my-ide--root)))
    (compile (my-ide--command action))))

(defun my-ide-configure ()
  "Install/configure the current project for a debug build."
  (interactive)
  (my-ide--compile-action 'configure))

(defun my-ide-build ()
  "Build or validate the current project."
  (interactive)
  (my-ide--compile-action 'build))

(defun my-ide-run ()
  "Run the current project or file."
  (interactive)
  (my-ide--compile-action 'run))

(defun my-ide-test ()
  "Run tests for the current project."
  (interactive)
  (my-ide--compile-action 'test))

(defun my-ide--build-executables ()
  "Return plausible executable files below the project's build directory."
  (let ((build (expand-file-name "build" (my-ide--root))))
    (when (file-directory-p build)
      (seq-filter
       (lambda (file)
         (and (file-regular-p file)
              (file-executable-p file)
              (not (string-match-p "/CMakeFiles/" file))
              (not (string-match-p
                    "\\.\\(a\\|o\\|so\\|dylib\\|cmake\\|json\\|txt\\|ninja\\)\\'"
                    file))))
       (directory-files-recursively build "" nil)))))

(defun my-ide-cpp-debug-program ()
  "Return a C/C++ executable from build/, prompting when needed."
  (let ((executables (my-ide--build-executables)))
    (pcase (length executables)
      (0 (read-file-name "Executable to debug: "
                         (expand-file-name "build" (my-ide--root)) nil t))
      (1 (car executables))
      (_ (completing-read "Executable to debug: " executables nil t)))))

(defun my-ide-lldb-dap-command ()
  "Return an installed lldb-dap command, including Homebrew LLVM."
  (or (executable-find "lldb-dap")
      (seq-find #'file-executable-p
                '("/opt/homebrew/opt/llvm/bin/lldb-dap"
                  "/usr/local/opt/llvm/bin/lldb-dap"
                  "/Library/Developer/CommandLineTools/usr/bin/lldb-dap"
                  "/Applications/Xcode.app/Contents/Developer/usr/bin/lldb-dap"))
      "lldb-dap"))

(defun my-ide-lua-adapter ()
  "Return the pinned local Lua debug adapter script."
  (expand-file-name
   "lua-local/extension/extension/debugAdapter.js" dape-adapter-dir))

(defun my-ide-lua-adapter-args ()
  "Return command arguments for the local Lua debug adapter."
  (list (or (my-ide-lua-adapter)
            (user-error "npm is required for the Lua debug adapter"))))

(use-package dape
  :bind (("C-c d d" . dape)
         ("C-c d b" . dape-breakpoint-toggle)
         ("C-c d c" . dape-continue)
         ("C-c d n" . dape-next)
         ("C-c d s" . dape-step-in)
         ("C-c d o" . dape-step-out)
         ("C-c d e" . dape-evaluate-expression)
         ("C-c d i" . dape-info)
         ("C-c d r" . dape-restart)
         ("C-c d q" . dape-quit))
  :custom
  (dape-buffer-window-arrangement 'right)
  (dape-inlay-hints nil)
  :config
  (add-to-list
   'dape-configs
   '(nu-debugpy
     modes (python-mode python-ts-mode)
     ensure dape-ensure-command
     command "debugpy-adapter"
     command-args ("--host" "127.0.0.1" "--port" :autoport)
     port :autoport
     :type "python"
     :request "launch"
     :cwd my-ide--root
     :program dape-buffer-default
     :args []
     :justMyCode nil
     :stopOnEntry nil))
  (add-to-list
   'dape-configs
   '(nu-cmake-lldb
     modes (c-mode c-ts-mode c++-mode c++-ts-mode)
     ensure dape-ensure-command
     command my-ide-lldb-dap-command
     command-cwd my-ide--root
     compile "cmake --build build -j"
     :type "lldb-dap"
     :request "launch"
     :cwd my-ide--root
     :program my-ide-cpp-debug-program
     :stopOnEntry nil))
  (add-to-list
   'dape-configs
   '(nu-lua-local
     modes (lua-mode lua-ts-mode)
     ensure (lambda (config)
              (dape-ensure-command config)
              (unless (and (my-ide-lua-adapter)
                           (file-readable-p (my-ide-lua-adapter)))
                (user-error "Install local-lua-debugger-vscode with npm")))
     command "node"
     command-args my-ide-lua-adapter-args
     :type "lua-local"
     :request "launch"
     :cwd my-ide--root
     :program (:lua "lua" :file dape-buffer-default)
     :stopOnEntry nil)))

(defun my-ide-debug ()
  "Start the debugger appropriate for the current language."
  (interactive)
  (pcase (my-ide--language)
    ('elisp (call-interactively #'edebug-defun))
    ('lisp (call-interactively #'sly))
    (_ (call-interactively #'dape))))

(defconst my-ide-doctor-tools
  '("rg" "git" "cmake" "clangd" "clang-format"
    "go" "gopls" "dlv"
    "node" "npm" "typescript-language-server" "tsx"
    "python3" "pyright-langserver"
    "lua" "luac" "lua-language-server" "busted"
    "sbcl")
  "Executables checked by `my-ide-doctor'.")

(defun my-ide-doctor ()
  "Show availability of language servers, runners, and debuggers."
  (interactive)
  (with-current-buffer (get-buffer-create "*IDE Doctor*")
    (let ((inhibit-read-only t))
      (erase-buffer)
      (insert (format "Emacs %s\nConfig %s\n\n" emacs-version user-emacs-directory))
      (dolist (tool my-ide-doctor-tools)
        (insert (format "%-30s %s\n"
                        tool
                        (or (executable-find tool) "MISSING"))))
      (insert (format "%-30s %s\n"
                      "lldb-dap"
                      (my-ide-lldb-dap-command)))
      (insert (format "\n%-30s %s\n"
                      "Lua debug adapter"
                      (or (and (my-ide-lua-adapter)
                               (file-readable-p (my-ide-lua-adapter))
                               (my-ide-lua-adapter))
                          "MISSING")))
      (insert (format "%-30s %s\n"
                      "JavaScript debug adapter"
                      (let ((adapter
                             (expand-file-name
                              "js-debug/src/dapDebugServer.js"
                              dape-adapter-dir)))
                        (if (file-readable-p adapter) adapter "MISSING"))))
      (special-mode))
    (pop-to-buffer (current-buffer))))

(keymap-global-set "C-c i c" #'my-ide-configure)
(keymap-global-set "C-c i b" #'my-ide-build)
(keymap-global-set "C-c i r" #'my-ide-run)
(keymap-global-set "C-c i t" #'my-ide-test)
(keymap-global-set "C-c i d" #'my-ide-debug)
(keymap-global-set "C-c i ?" #'my-ide-doctor)

(provide 'my-ide)
;;; my-ide.el ends here
