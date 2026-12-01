#!/bin/sh
# Crée (ou remplace) les data views Kibana pointant sur les data streams OTel.

create_view() {
  curl -s -o /dev/null -w "data view $2 : HTTP %{http_code}\n" \
    -X POST http://kibana:5601/api/data_views/data_view \
    -H 'kbn-xsrf: true' -H 'Content-Type: application/json' \
    -d "{\"override\": true, \"data_view\": {\"id\": \"$1\", \"title\": \"$3\", \"name\": \"$2\", \"timeFieldName\": \"@timestamp\"}}"
}

create_view notadesk-logs "NotaDesk logs" "logs-*.otel-*"
create_view notadesk-traces "NotaDesk traces" "traces-*.otel-*"
