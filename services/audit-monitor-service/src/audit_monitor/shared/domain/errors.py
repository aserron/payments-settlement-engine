"""Shared domain exceptions mapped to RFC 9457 Problem Details at the HTTP boundary."""

from dataclasses import dataclass


@dataclass(frozen=True)
class ValidationErrorDetail:
    field: str
    message: str


class DomainError(Exception):
    """Base domain exception with structured RFC 9457 metadata."""

    def __init__(
        self,
        *,
        status: int,
        type_slug: str,
        title: str,
        code: str,
        detail: str,
        errors: tuple[ValidationErrorDetail, ...] = (),
    ) -> None:
        super().__init__(detail)
        self.status = status
        self.type_slug = type_slug
        self.title = title
        self.code = code
        self.detail = detail
        self.errors = errors

    @classmethod
    def bad_request(cls, code: str, detail: str) -> "DomainError":
        return cls(
            status=400,
            type_slug="bad-request",
            title="Bad Request",
            code=code,
            detail=detail,
        )

    @classmethod
    def not_found(cls, code: str, detail: str) -> "DomainError":
        return cls(
            status=404,
            type_slug="not-found",
            title="Not Found",
            code=code,
            detail=detail,
        )

    @classmethod
    def unprocessable(cls, code: str, detail: str) -> "DomainError":
        return cls(
            status=422,
            type_slug="unprocessable-entity",
            title="Unprocessable Entity",
            code=code,
            detail=detail,
        )

    @classmethod
    def service_unavailable(cls, code: str, detail: str) -> "DomainError":
        return cls(
            status=503,
            type_slug="service-unavailable",
            title="Service Unavailable",
            code=code,
            detail=detail,
        )

    @classmethod
    def internal_error(cls, code: str, detail: str) -> "DomainError":
        return cls(
            status=500,
            type_slug="internal-error",
            title="Internal Server Error",
            code=code,
            detail=detail,
        )
