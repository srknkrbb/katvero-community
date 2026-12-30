#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-only
# Isolated test deployment. Never mount the root signing directory.
set -eu
umask 077
dest=${1:?Provide a new directory outside this repository}
mkdir "$dest"
cd "$dest"
mkdir root issuer intake client
openssl req -x509 -newkey ed25519 -nodes -days 365 -subj /CN=KatveroLabRoot -keyout root/ca.key -out root/ca.pem -addext 'basicConstraints=critical,CA:TRUE'
openssl req -new -newkey ed25519 -nodes -subj /CN=KatveroCollectorIssuer -keyout issuer/issuer.key -out root/request
printf 'basicConstraints=critical,CA:TRUE,pathlen:0\nkeyUsage=critical,keyCertSign,cRLSign\n' >root/extensions
sign(){
 openssl x509 -req -in root/request -CA root/ca.pem -CAkey root/ca.key -CAcreateserial -out "$1" -days 180 -extfile root/extensions
}
sign issuer/issuer.pem
for host in intake issuer;do
 printf 'extendedKeyUsage=serverAuth\nsubjectAltName=DNS:%s\n' "$host" >root/extensions
 openssl req -new -newkey ed25519 -nodes -subj "/CN=$host" -keyout "$host/key.pem" -out root/request
 sign "$host/cert.pem"
done
mv issuer/key.pem issuer/server.key
mv issuer/cert.pem issuer/server.pem
for node in intake client;do cat root/ca.pem issuer/issuer.pem >"$node/ca.pem"; done
