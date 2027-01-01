"""RFC 9457 Problem Details exception handlers for FastAPI."""

from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from audit_monitor.shared.domain.errors import DomainError

ERROR_BASE_URI = "https://errors.payments-settlement-engine.local"
PROBLEM_MEDIA_TYPE = "application/problem+json"


def _problem_response(
    *,
    status: int,
    type_slug: str,
    title: str,
    detail: str,
    instance: str,
    code: str,
    errors: list[dict[str, str]] | None = None,
) -> JSONResponse:
    payload: dict[str, Any] = {
        "type": f"{ERROR_BASE_URI}/{type_slug}",
        "title": title,
        "status": status,
        "detail": detail,
        "instance": instance,
        "code": code,
    }
    if errors:
        payload["errors"] = errors
    return JSONResponse(status_code=status, content=payload, media_type=PROBLEM_MEDIA_TYPE)


def register_exception_handlers(app: FastAPI) -> None:
    """Register global RFC 9457 Problem Details handlers on the FastAPI app."""

    @app.exception_handler(DomainError)
    async def handle_domain_error(request: Request, exc: DomainError) -> JSONResponse:
        errors = [{"field": e.field, "message": e.message} for e in exc.errors] or None
        return _problem_response(
            status=exc.status,
            type_slug=exc.type_slug,
            title=exc.title,
            detail=exc.detail,
            instance=request.url.path,
            code=exc.code,
            errors=errors,
        )

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        errors = [
            {
                "field": ".".join(str(part) for part in err.get("loc", ())),
                "message": str(err.get("msg", "Invalid value.")),
            }
            for err in exc.errors()
        ]
        return _problem_response(
            status=400,
            type_slug="bad-request",
            title="Bad Request",
            detail="Request validation failed.",
            instance=request.url.path,
            code="VALIDATION_ERROR",
            errors=errors,
        )

    @app.exception_handler(StarletteHTTPException)
    async def handle_http_exception(request: Request, exc: StarletteHTTPException) -> JSONResponse:
        slug = "not-found" if exc.status_code == 404 else "bad-request"
        title = "Not Found" if exc.status_code == 404 else "HTTP Error"
        return _problem_response(
            status=exc.status_code,
            type_slug=slug,
            title=title,
            detail=str(exc.detail),
            instance=request.url.path,
            code=f"HTTP_{exc.status_code}",
        )

    @app.exception_handler(Exception)
    async def handle_unexpected_error(request: Request, _exc: Exception) -> JSONResponse:
        return _problem_response(
            status=500,
            type_slug="internal-error",
            title="Internal Server Error",
            detail="An unexpected internal error occurred.",
            instance=request.url.path,
            code="INTERNAL_ERROR",
        )
