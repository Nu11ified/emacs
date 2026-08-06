;;; main.el --- Emacs Lisp smoke fixture -*- lexical-binding: t; -*-

(require 'ert)

(defun emacs-ide-smoke-answer ()
  "Return the smoke-test answer."
  42)

(ert-deftest emacs-ide-smoke-answer-test ()
  (should (= (emacs-ide-smoke-answer) 42)))

(when noninteractive
  (princ (format "elisp:%d\n" (emacs-ide-smoke-answer))))

;;; main.el ends here
