(defun answer () 42)

(assert (= (answer) 42))
(format t "lisp:~D~%" (answer))
