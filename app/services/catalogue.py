"""Public read models and the shared, lockable consultation candidate query."""

from app.db.runtime import require

WINDOW = """SELECT s.public_slug AS branch_id,w.id AS slot_id,w.start_at,w.end_at,w.version,p.resource_code,s.service_code,
                   s.id AS service_id,s.price_paise,p.id AS practitioner_id,
                   w.capacity_limit-w.booked_count-active_hold_count(w.id) AS remaining_capacity
            FROM slots w JOIN practitioners p ON p.id=w.practitioner_id AND p.branch_id=w.branch_id
            JOIN resource_services r ON r.practitioner_id=p.id
            JOIN catalogue_offerings s ON s.id=r.service_id AND s.branch_id=w.branch_id AND s.org_id=p.org_id
            WHERE w.branch_id=%s AND p.org_id=%s AND p.active AND p.credentials_verified
            AND p.category IN ('DOCTOR','DIETITIAN','QUALIFIED_PRACTITIONER')
            AND p.resource_code ~ '^[A-Za-z0-9_-]{1,64}$' AND s.consultation
            AND w.start_at>clock_timestamp() AND w.end_at=w.start_at+interval '30 minutes' """


def branches(tx):
    return tx.db.execute(
        """SELECT public_slug AS id,locality,capacity_window_minutes
        FROM catalogue_branches WHERE org_id=%s ORDER BY public_slug""",
        (tx.org,),
    ).fetchall()


def public_branch(tx, slug):
    result = tx.one(
        "SELECT id FROM catalogue_branches WHERE public_slug=%s AND org_id=%s",
        (slug, tx.org),
    )
    require(result, 404, "BRANCH_UNAVAILABLE")
    return result["id"]


def catalogue(tx, slug):
    return tx.db.execute(
        """SELECT public_slug AS branch_id,service_code,title,stream,price_paise,
             is_package,is_outsourced,glucose_protocol,consultation FROM catalogue_offerings
             WHERE branch_id=%s AND org_id=%s ORDER BY service_code""",
        (public_branch(tx, slug), tx.org),
    ).fetchall()


def availability(tx, slug, service_code, *, day=None, practitioner=None):
    params = [public_branch(tx, slug), tx.org]
    query = WINDOW
    if service_code is not None:
        query += " AND s.service_code=%s"
        params.append(service_code)
    if day is not None:
        query += " AND (w.start_at AT TIME ZONE 'Asia/Kolkata')::date=%s"
        params.append(day)
    if practitioner is not None:
        query += " AND p.resource_code=%s"
        params.append(practitioner)
    return tx.db.execute(
        """SELECT branch_id,slot_id,start_at,end_at,resource_code,service_code,remaining_capacity,version
        FROM ("""
        + query
        + """) candidates WHERE remaining_capacity>0
        ORDER BY start_at,service_code,resource_code LIMIT 100""",
        params,
    ).fetchall()
