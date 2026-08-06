# Emacs configuration

This repository is the source for the Emacs configuration at
`~/.config/emacs`. The bootstrap script links whichever directory contains the
script, so the repository can be cloned anywhere.

## Install

Run:

```bash
./bootstrap.sh
```

The script creates `~/.config` if needed, backs up a non-symlink
`~/.config/emacs`, preserves legacy startup paths such as `~/.emacs` and
`~/.emacs.d` (which otherwise take precedence), and links this repository into
place.

After starting Emacs, evaluate `user-emacs-directory` with `M-:`. It should
return `~/.config/emacs/`.

## Layout

- `init.el` contains the main configuration.
- `early-init.el` contains settings applied before normal initialization.
- `lisp/` is for local Emacs Lisp modules.
- `packages/` is for locally managed packages.
