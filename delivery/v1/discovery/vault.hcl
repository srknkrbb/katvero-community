ui = false
disable_mlock = true
cluster_addr = "https://127.0.0.1:8201"
api_addr = "https://vault:8200"
storage "raft" {
  path = "/vault-data"
  node_id = "katvero-lab"
}
listener "tcp" {
  address = "0.0.0.0:8200"
  cluster_address = "127.0.0.1:8201"
  tls_cert_file = "/cert/server.crt"
  tls_key_file = "/cert/server.key"
  tls_min_version = "tls12"
}
