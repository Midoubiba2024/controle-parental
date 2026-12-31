#!/bin/sh
exec pwsh -NoLogo -NoProfile -File "$(dirname "$0")/Faux-Adb.ps1" "$@"
