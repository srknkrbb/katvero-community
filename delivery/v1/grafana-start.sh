#!/bin/sh
set -eu
# Managed stack only. No Docker socket. Reload only the instance started here.
dir=/run/katvero-auth
stamp() { cat "$dir/revision" 2>/dev/null || true; }
while :; do
    version=$(stamp)
    if [ -s "$dir/ldap.toml" ]; then
        export GF_AUTH_LDAP_ENABLED=true GF_AUTH_LDAP_ALLOW_SIGN_UP=true GF_AUTH_LDAP_CONFIG_FILE="$dir/ldap.toml"
    else
        export GF_AUTH_LDAP_ENABLED=false
    fi
    /run.sh "$@" &
    pid=$!
    trap 'kill -TERM "$pid" 2>/dev/null || true; wait "$pid" || true; exit 0' TERM INT
    while kill -0 "$pid" 2>/dev/null; do
        sleep 2
        if [ "$version" != "$(stamp)" ]; then
            kill -TERM "$pid" || true
            wait "$pid" || true
            continue 2
        fi
    done
    wait "$pid"
    exit 1
done
