from models.audit_log import AuditLog
from services.audit_service import redact_audit_value, request_action


def test_audit_model_has_extended_context_without_ip_address() -> None:
    columns = AuditLog.__table__.columns
    assert "ip_address" not in columns
    assert {
        "actor_email", "actor_role", "actor_name", "category", "result",
        "summary", "route", "http_method", "request_id", "event_metadata",
    }.issubset(columns.keys())
    assert columns["node_id"].nullable is True


def test_redaction_removes_nested_credentials_and_signed_urls() -> None:
    value = {
        "email": "admin@example.test",
        "password": "secret-password",
        "nested": {
            "access_token": "jwt-value",
            "upload_url": "https://signed.example.test",
            "safe": "kept",
        },
    }
    redacted = redact_audit_value(value)
    assert redacted["email"] == "admin@example.test"
    assert redacted["password"] == "[REDACTED]"
    assert redacted["nested"]["access_token"] == "[REDACTED]"
    assert redacted["nested"]["upload_url"] == "[REDACTED]"
    assert redacted["nested"]["safe"] == "kept"


def test_request_actions_cover_security_and_business_mutations() -> None:
    assert request_action("POST", "/v1/auth/token") == "LOGIN"
    assert request_action("POST", "/v1/auth/logout") == "LOGOUT"
    assert request_action("PATCH", "/v1/admin/nodes/{node_id}/approve") == "APPROVE"
    assert request_action("DELETE", "/v1/admin/inspectors/{node_id}") == "DELETE"
