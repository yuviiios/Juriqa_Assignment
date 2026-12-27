def test_registration_ownership_and_revocation(client, document):
    url = "/v1/documents/" + document["id"]
    assert client.get("/health/ready").is_success
    assert client.get(url + "/status", headers={"x-juriqa-key": "bad"}).status_code == 401
    assert client.get(url + "/status", headers={"x-juriqa-owner": "b" * 64}).status_code == 404
    assert client.post("/v1/documents/index", json=document).json()["status"] == "pending"
    assert client.post("/v1/documents/index", json={**document, "text": "changed"}).status_code == 409
    assert client.delete(url + "/index").is_success
    assert client.get(url + "/status").status_code == 404
    assert client.post("/v1/documents/index", json=document).status_code == 404


def test_validation_does_not_echo_private_content(client):
    response = client.post("/v1/documents/index", json={"text": "confidential"})
    assert response.status_code == 422 and "confidential" not in response.text


def test_metrics_require_service_key(client):
    assert client.get("/metrics", headers={"x-juriqa-key": "bad"}).status_code == 401
    assert "juriqa_research_seconds" in client.get("/metrics").text
