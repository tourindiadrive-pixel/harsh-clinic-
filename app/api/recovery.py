from fastapi import APIRouter, Request

from app.services import refunds

router = APIRouter(prefix="/api/v1")


@router.post("/appointments/{appointment_id}/cancel")
def cancel(appointment_id: str, request: Request):
    return refunds.decide(request, "CANCEL", appointment_id)


@router.post("/staff/practitioners/unavailable")
def unavailable(request: Request):
    return refunds.decide(request, "UNAVAILABLE")


@router.post("/appointments/{appointment_id}/reschedule")
def reschedule(appointment_id: str, request: Request):
    return refunds.decide(request, "RESCHEDULE", appointment_id)


@router.post("/payments/refunds")
def refund(request: Request):
    return refunds.decide(request, "REFUND")


@router.post("/payments/refunds/{ref}/submit")
def submit(ref: str, request: Request):
    return refunds.provider_action(request, ref, True)


@router.post("/payments/refunds/{ref}/sync")
def sync(ref: str, request: Request):
    return refunds.provider_action(request, ref, False)
