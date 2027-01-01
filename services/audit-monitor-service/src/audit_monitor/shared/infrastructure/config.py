"""Typed runtime configuration loaded from environment variables."""

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Configuration for audit-monitor-service."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    port: int = Field(default=8084, alias="PORT")
    db_url: str = Field(
        default="postgresql://audit_app:audit_dev_pass@localhost:5432/payments_settlement",
        alias="DB_URL",
    )
    fx_service_url: str = Field(default="http://localhost:8082", alias="FX_SERVICE_URL")
    merchant_service_url: str = Field(default="http://localhost:8081", alias="MERCHANT_SERVICE_URL")
    cutoff_interval_seconds: int = Field(default=300, alias="AUDIT_CUTOFF_INTERVAL_SECONDS")
    overdue_locked_seconds: int = Field(default=300, alias="AUDIT_OVERDUE_LOCKED_SECONDS")
    alert_sync_interval_seconds: int = Field(default=5, alias="AUDIT_ALERT_SYNC_INTERVAL_SECONDS")
