import csv
import io
import os
import random
import unicodedata
from datetime import date, datetime, time, timedelta, timezone
from functools import wraps
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from bson import ObjectId
from flask import Flask, jsonify, request
from flask_cors import CORS
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer
from pymongo import ASCENDING, MongoClient, ReturnDocument
from pymongo.errors import DuplicateKeyError
from werkzeug.security import check_password_hash, generate_password_hash


MONGO_URI = os.getenv("MONGO_URI", "mongodb://localhost:27017")
DB_NAME = os.getenv("POS_DB_NAME", "posprod")
SECRET_KEY = os.getenv("POS_SECRET_KEY", "posprod-dev-secret-change-me")
TOKEN_MAX_AGE = int(os.getenv("POS_TOKEN_MAX_AGE", str(60 * 60 * 12)))

try:
    BUSINESS_TZ = ZoneInfo(os.getenv("POS_TIMEZONE", "America/Mexico_City"))
except (ZoneInfoNotFoundError, ValueError):
    BUSINESS_TZ = timezone(timedelta(hours=int(os.getenv("POS_TIMEZONE_OFFSET_HOURS", "-6"))))

client = MongoClient(MONGO_URI)
db = client[DB_NAME]
serializer = URLSafeTimedSerializer(SECRET_KEY, salt="posprod-auth")


PRODUCT_TYPES = {"PRODUCTO", "PESABLE", "SERVICIO"}
UNITS = {"PZA", "KG", "SERV"}
PAYMENT_METHODS = {"EFECTIVO", "TARJETA", "TRANSFERENCIA", "MIXTO"}


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def local_now() -> datetime:
    return now_utc().astimezone(BUSINESS_TZ)


def business_day_bounds(value: Any = None) -> tuple[str, datetime, datetime]:
    if value:
        try:
            business_date = datetime.strptime(str(value), "%Y-%m-%d").date()
        except ValueError as exc:
            raise ValueError("Fecha invalida. Usa formato YYYY-MM-DD.") from exc
    else:
        business_date = local_now().date()

    start_local = datetime.combine(business_date, time.min, tzinfo=BUSINESS_TZ)
    end_local = start_local + timedelta(days=1)
    return business_date.isoformat(), start_local.astimezone(timezone.utc), end_local.astimezone(timezone.utc)


def month_bounds(value: Any = None) -> tuple[str, datetime, datetime]:
    business_date, _, _ = business_day_bounds(value)
    parsed = datetime.strptime(business_date, "%Y-%m-%d").date()
    start_date = parsed.replace(day=1)
    if start_date.month == 12:
        next_month = start_date.replace(year=start_date.year + 1, month=1)
    else:
        next_month = start_date.replace(month=start_date.month + 1)

    start_local = datetime.combine(start_date, time.min, tzinfo=BUSINESS_TZ)
    end_local = datetime.combine(next_month, time.min, tzinfo=BUSINESS_TZ)
    return start_date.isoformat(), start_local.astimezone(timezone.utc), end_local.astimezone(timezone.utc)


def business_timezone_name() -> str:
    return str(getattr(BUSINESS_TZ, "key", BUSINESS_TZ))


def local_business_date(value: datetime) -> str:
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(BUSINESS_TZ).date().isoformat()


def money(value: Any) -> float:
    return round(float(value or 0), 2)


def quantity(value: Any) -> float:
    return round(float(value or 0), 3)


def parse_bool(value: Any, default: bool = False) -> bool:
    if value is None or value == "":
        return default
    if isinstance(value, bool):
        return value
    return str(value).strip().lower() in {"1", "true", "si", "sí", "yes", "y", "activo"}


def public_id(value: Any) -> str:
    return str(value)


def serialize(value: Any) -> Any:
    if isinstance(value, ObjectId):
        return str(value)
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, list):
        return [serialize(item) for item in value]
    if isinstance(value, dict):
        result = {}
        for key, item in value.items():
            result["id" if key == "_id" else key] = serialize(item)
        return result
    return value


def api_response(payload: Any = None, status: int = 200, **extra: Any):
    body = {"ok": status < 400}
    if payload is not None:
        body["data"] = serialize(payload)
    body.update(extra)
    return jsonify(body), status


def fail(message: str, status: int = 400, **extra: Any):
    return api_response(None, status, error=message, **extra)


def public_user(user: dict[str, Any]) -> dict[str, Any]:
    manager_id = user.get("managedBy")
    return {
        "id": public_id(user["_id"]),
        "username": user["username"],
        "name": user.get("name", user["username"]),
        "role": user.get("role", "cashier"),
        "active": bool(user.get("active", True)),
        "managedBy": public_id(manager_id) if manager_id else None,
        "createdAt": user.get("createdAt"),
        "updatedAt": user.get("updatedAt"),
    }


def token_for(user: dict[str, Any]) -> str:
    payload = {
        "id": public_id(user["_id"]),
        "username": user["username"],
        "name": user.get("name", user["username"]),
        "role": user.get("role", "cashier"),
    }
    return serializer.dumps(payload)


def current_user_from_token() -> dict[str, Any] | None:
    header = request.headers.get("Authorization", "")
    if not header.startswith("Bearer "):
        return None

    token = header.removeprefix("Bearer ").strip()
    try:
        payload = serializer.loads(token, max_age=TOKEN_MAX_AGE)
    except (BadSignature, SignatureExpired):
        return None

    user_id = payload.get("id")
    if not ObjectId.is_valid(user_id):
        return None

    return db.users.find_one({"_id": ObjectId(user_id), "active": True})


def require_auth(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        user = current_user_from_token()
        if not user:
            return fail("Sesión no válida o expirada.", 401)
        request.user = user
        return fn(*args, **kwargs)

    return wrapper


def require_role(*roles: str):
    def decorator(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            user = current_user_from_token()
            if not user:
                return fail("Sesión no válida o expirada.", 401)
            if user.get("role") not in roles:
                return fail("No tienes permiso para esta acción.", 403)
            request.user = user
            return fn(*args, **kwargs)

        return wrapper

    return decorator


def managed_user_filter(user: dict[str, Any], *, include_self: bool = False) -> dict[str, Any]:
    if user.get("role") == "admin":
        return {}

    filters: list[dict[str, Any]] = [{"managedBy": user["_id"]}]
    if include_self:
        filters.append({"_id": user["_id"]})
    return {"$or": filters}


def can_manage_user(manager: dict[str, Any], target: dict[str, Any]) -> bool:
    if manager.get("role") == "admin":
        return True
    if target["_id"] == manager["_id"]:
        return True
    return target.get("managedBy") == manager["_id"]


def manageable_user_ids(user: dict[str, Any], *, include_self: bool = True) -> list[ObjectId]:
    filters = managed_user_filter(user, include_self=include_self)
    return [item["_id"] for item in db.users.find(filters, {"_id": 1})]


def payment_summary_template() -> dict[str, dict[str, Any]]:
    return {
        method: {"method": method, "count": 0, "total": 0.0}
        for method in sorted(PAYMENT_METHODS)
    }


def sales_filters(
    start: datetime,
    end: datetime,
    user_id: ObjectId | None = None,
    user_ids: list[ObjectId] | None = None,
) -> dict[str, Any]:
    filters: dict[str, Any] = {
        "createdAt": {"$gte": start, "$lt": end},
        "status": "PAID",
    }
    if user_ids is not None:
        filters["cashier.id"] = {"$in": user_ids}
    elif user_id:
        filters["cashier.id"] = user_id
    return filters


def summarize_sales_records(sales: list[dict[str, Any]]) -> dict[str, Any]:
    payments = payment_summary_template()
    top_products: dict[str, dict[str, Any]] = {}

    summary: dict[str, Any] = {
        "salesCount": len(sales),
        "grossSales": 0.0,
        "discounts": 0.0,
        "taxes": 0.0,
        "netSales": 0.0,
        "cashSales": 0.0,
        "itemsSold": 0.0,
        "averageTicket": 0.0,
        "payments": [],
        "topProducts": [],
    }

    for sale in sales:
        subtotal = money(sale.get("subtotal"))
        discount = money(sale.get("discount"))
        tax = money(sale.get("tax"))
        total = money(sale.get("total"))
        payment = sale.get("payment") or {}
        method = str(payment.get("method", "EFECTIVO")).upper()

        summary["grossSales"] = money(summary["grossSales"] + subtotal)
        summary["discounts"] = money(summary["discounts"] + discount)
        summary["taxes"] = money(summary["taxes"] + tax)
        summary["netSales"] = money(summary["netSales"] + total)

        if method not in payments:
            payments[method] = {"method": method, "count": 0, "total": 0.0}
        payments[method]["count"] += 1
        payments[method]["total"] = money(payments[method]["total"] + total)

        if method == "EFECTIVO":
            collected = money(money(payment.get("received")) - money(payment.get("change")))
            summary["cashSales"] = money(summary["cashSales"] + collected)

        for item in sale.get("items", []):
            qty = quantity(item.get("quantity"))
            total_item = money(item.get("total"))
            summary["itemsSold"] = quantity(summary["itemsSold"] + qty)
            key = str(item.get("productId") or item.get("sku") or item.get("name"))
            if key not in top_products:
                top_products[key] = {
                    "productId": public_id(item.get("productId")) if item.get("productId") else None,
                    "sku": item.get("sku"),
                    "name": item.get("name", "Producto"),
                    "quantity": 0.0,
                    "total": 0.0,
                }
            top_products[key]["quantity"] = quantity(top_products[key]["quantity"] + qty)
            top_products[key]["total"] = money(top_products[key]["total"] + total_item)

    if summary["salesCount"]:
        summary["averageTicket"] = money(summary["netSales"] / summary["salesCount"])

    summary["payments"] = sorted(
        [item for item in payments.values() if item["count"] or item["total"]],
        key=lambda item: item["total"],
        reverse=True,
    )
    summary["topProducts"] = sorted(
        top_products.values(),
        key=lambda item: item["total"],
        reverse=True,
    )[:8]
    return summary


def summarize_sales(
    start: datetime,
    end: datetime,
    user_id: ObjectId | None = None,
    user_ids: list[ObjectId] | None = None,
) -> dict[str, Any]:
    sales = list(db.sales.find(sales_filters(start, end, user_id=user_id, user_ids=user_ids)))
    return summarize_sales_records(sales)


def sales_statistics_bounds(
    from_value: Any = None,
    to_value: Any = None,
) -> tuple[date, date, datetime, datetime]:
    today = local_now().date()
    try:
        to_date = datetime.strptime(str(to_value), "%Y-%m-%d").date() if to_value else today
        from_date = (
            datetime.strptime(str(from_value), "%Y-%m-%d").date()
            if from_value
            else to_date - timedelta(days=29)
        )
    except ValueError as exc:
        raise ValueError("Fecha invalida. Usa formato YYYY-MM-DD.") from exc

    if from_date > to_date:
        raise ValueError("La fecha inicial no puede ser posterior a la fecha final.")

    days = (to_date - from_date).days + 1
    if days > 366:
        raise ValueError("El rango maximo permitido es de 366 dias.")

    _, start, _ = business_day_bounds(from_date.isoformat())
    _, _, end = business_day_bounds(to_date.isoformat())
    return from_date, to_date, start, end


def sales_series(
    sales: list[dict[str, Any]],
    from_date: date,
    to_date: date,
) -> list[dict[str, Any]]:
    rows: dict[str, dict[str, Any]] = {}
    current = from_date
    while current <= to_date:
        key = current.isoformat()
        rows[key] = {
            "date": key,
            "salesCount": 0,
            "grossSales": 0.0,
            "discounts": 0.0,
            "taxes": 0.0,
            "netSales": 0.0,
            "itemsSold": 0.0,
            "averageTicket": 0.0,
        }
        current += timedelta(days=1)

    for sale in sales:
        created_at = sale.get("createdAt")
        if not isinstance(created_at, datetime):
            continue
        key = local_business_date(created_at)
        row = rows.get(key)
        if not row:
            continue

        row["salesCount"] += 1
        row["grossSales"] = money(row["grossSales"] + money(sale.get("subtotal")))
        row["discounts"] = money(row["discounts"] + money(sale.get("discount")))
        row["taxes"] = money(row["taxes"] + money(sale.get("tax")))
        row["netSales"] = money(row["netSales"] + money(sale.get("total")))
        row["itemsSold"] = quantity(
            row["itemsSold"]
            + sum(quantity(item.get("quantity")) for item in sale.get("items", []))
        )

    for row in rows.values():
        if row["salesCount"]:
            row["averageTicket"] = money(row["netSales"] / row["salesCount"])

    return list(rows.values())


def sale_cash_amount(sale: dict[str, Any]) -> float:
    payment = sale.get("payment") or {}
    if str(payment.get("method", "")).upper() != "EFECTIVO":
        return 0.0
    return money(money(payment.get("received")) - money(payment.get("change")))


def detailed_sales(
    start: datetime,
    end: datetime,
    user_id: ObjectId | None = None,
    user_ids: list[ObjectId] | None = None,
) -> list[dict[str, Any]]:
    filters: dict[str, Any] = {
        "createdAt": {"$gte": start, "$lt": end},
        "status": "PAID",
    }
    if user_id:
        filters["cashier.id"] = user_id
    if user_ids is not None:
        filters["cashier.id"] = {"$in": user_ids}

    sales = list(db.sales.find(filters).sort([("createdAt", ASCENDING)]))
    for sale in sales:
        sale["cashCollected"] = sale_cash_amount(sale)
    return sales


def product_sales_breakdown(sales: list[dict[str, Any]]) -> list[dict[str, Any]]:
    products: dict[str, dict[str, Any]] = {}
    for sale in sales:
        for item in sale.get("items", []):
            key = str(item.get("productId") or item.get("sku") or item.get("name"))
            if key not in products:
                products[key] = {
                    "productId": public_id(item.get("productId")) if item.get("productId") else None,
                    "sku": item.get("sku"),
                    "name": item.get("name", "Producto"),
                    "quantity": 0.0,
                    "total": 0.0,
                }
            products[key]["quantity"] = quantity(products[key]["quantity"] + quantity(item.get("quantity")))
            products[key]["total"] = money(products[key]["total"] + money(item.get("total")))
    return sorted(products.values(), key=lambda item: item["total"], reverse=True)


def payment_breakdown_from_sales(sales: list[dict[str, Any]]) -> list[dict[str, Any]]:
    payments = payment_summary_template()
    for sale in sales:
        method = str((sale.get("payment") or {}).get("method", "EFECTIVO")).upper()
        if method not in payments:
            payments[method] = {"method": method, "count": 0, "total": 0.0}
        payments[method]["count"] += 1
        payments[method]["total"] = money(payments[method]["total"] + money(sale.get("total")))
    return sorted(
        [item for item in payments.values() if item["count"] or item["total"]],
        key=lambda item: item["total"],
        reverse=True,
    )


def closure_print_report(closure: dict[str, Any]) -> dict[str, Any]:
    business_date, start, end = business_day_bounds(closure["businessDate"])
    sales = detailed_sales(start, end, closure["userId"])
    return {
        "businessDate": business_date,
        "generatedAt": now_utc(),
        "store": {
            "name": os.getenv("POS_STORE_NAME", "Kodevia POS"),
            "address": os.getenv("POS_STORE_ADDRESS", "Sucursal principal"),
            "phone": os.getenv("POS_STORE_PHONE", ""),
        },
        "closure": closure,
        "sales": sales,
        "payments": payment_breakdown_from_sales(sales),
        "products": product_sales_breakdown(sales),
    }


def build_cash_closure(
    target_user: dict[str, Any],
    payload: dict[str, Any],
    closed_by: dict[str, Any],
) -> dict[str, Any]:
    business_date, start, end = business_day_bounds(payload.get("businessDate"))
    starting_cash = money(payload.get("startingCash"))
    withdrawals = money(payload.get("withdrawals"))
    declared_cash = money(payload.get("declaredCash"))
    sales_summary = summarize_sales(start, end, target_user["_id"])
    expected_cash = money(starting_cash + sales_summary["cashSales"] - withdrawals)
    difference = money(declared_cash - expected_cash)

    return {
        "businessDate": business_date,
        "userId": target_user["_id"],
        "cashier": {
            "id": target_user["_id"],
            "name": target_user.get("name", target_user["username"]),
            "username": target_user["username"],
        },
        "startingCash": starting_cash,
        "withdrawals": withdrawals,
        "declaredCash": declared_cash,
        "expectedCash": expected_cash,
        "difference": difference,
        "shortage": money(max(-difference, 0)),
        "surplus": money(max(difference, 0)),
        "sales": sales_summary,
        "notes": str(payload.get("notes", "")).strip(),
        "closedBy": {
            "id": closed_by["_id"],
            "name": closed_by.get("name", closed_by["username"]),
            "username": closed_by["username"],
        },
        "closedAt": now_utc(),
        "updatedAt": now_utc(),
    }


def daily_cash_report(value: Any, user: dict[str, Any]) -> dict[str, Any]:
    business_date, start, end = business_day_bounds(value)
    ids = manageable_user_ids(user, include_self=True)
    scoped_user_ids = ids if user.get("role") != "admin" else None
    closure_filter: dict[str, Any] = {"businessDate": business_date}
    user_filter: dict[str, Any] = {"active": True, "role": {"$ne": "admin"}}

    if user.get("role") != "admin":
        closure_filter["userId"] = {"$in": ids}
        user_filter["_id"] = {"$in": ids}

    closures = list(db.cash_closures.find(closure_filter).sort([("cashier.name", ASCENDING)]))
    active_people = list(db.users.find(user_filter).sort([("name", ASCENDING)]))
    closed_ids = {closure["userId"] for closure in closures}
    pending_users = [public_user(item) for item in active_people if item["_id"] not in closed_ids]

    totals = {
        "expectedCash": money(sum(closure.get("expectedCash", 0) for closure in closures)),
        "declaredCash": money(sum(closure.get("declaredCash", 0) for closure in closures)),
        "difference": money(sum(closure.get("difference", 0) for closure in closures)),
        "shortage": money(sum(closure.get("shortage", 0) for closure in closures)),
        "surplus": money(sum(closure.get("surplus", 0) for closure in closures)),
        "closedCount": len(closures),
        "pendingCount": len(pending_users),
    }

    return {
        "businessDate": business_date,
        "sales": summarize_sales(start, end, user_ids=scoped_user_ids),
        "closures": closures,
        "pendingUsers": pending_users,
        "totals": totals,
    }


def low_stock_order_report() -> dict[str, Any]:
    products = list(
        db.products.find(
            {
                "active": True,
                "type": {"$ne": "SERVICIO"},
                "stock": {"$ne": None},
                "$expr": {"$lte": ["$stock", "$minStock"]},
            }
        ).sort([("name", ASCENDING)])
    )

    supplier_ids = {
        supplier_id
        for product in products
        if isinstance((supplier_id := product.get("supplierId")), ObjectId)
    }
    supplier_by_id = {
        supplier["_id"]: supplier
        for supplier in db.suppliers.find({"_id": {"$in": list(supplier_ids)}})
    }

    groups: dict[ObjectId | None, dict[str, Any]] = {}
    unassigned_count = 0
    for product in products:
        supplier_id = product.get("supplierId")
        supplier = supplier_by_id.get(supplier_id) if isinstance(supplier_id, ObjectId) else None
        group_key = supplier["_id"] if supplier else None
        if not supplier:
            unassigned_count += 1
            supplier = {
                "_id": None,
                "name": "Sin proveedor asignado",
                "contactName": "",
                "email": "",
                "phone": "",
                "address": "",
                "notes": "",
                "active": False,
            }

        group = groups.setdefault(
            group_key,
            {
                "supplier": supplier,
                "items": [],
                "estimatedTotal": 0.0,
            },
        )

        current_stock = quantity(product.get("stock"))
        min_stock = quantity(product.get("minStock"))
        unit_increment = 0.001 if product.get("unit") == "KG" else 1.0
        configured_target = product.get("targetStock")
        try:
            configured_target = None if configured_target is None else quantity(configured_target)
        except (TypeError, ValueError):
            configured_target = None

        if configured_target is not None and configured_target > current_stock:
            target_stock = configured_target
        else:
            target_stock = quantity(max(2 * min_stock, min_stock + unit_increment))

        suggested_quantity = quantity(max(target_stock - current_stock, 0))
        unit_cost = money(product.get("cost"))
        estimated_total = money(suggested_quantity * unit_cost)
        group["items"].append(
            {
                "productId": product["_id"],
                "sku": product.get("sku", ""),
                "supplierSku": product.get("supplierSku", ""),
                "name": product.get("name", "Producto"),
                "unit": product.get("unit", "PZA"),
                "currentStock": current_stock,
                "minStock": min_stock,
                "targetStock": target_stock,
                "suggestedQuantity": suggested_quantity,
                "unitCost": unit_cost,
                "estimatedTotal": estimated_total,
            }
        )
        group["estimatedTotal"] = money(group["estimatedTotal"] + estimated_total)

    supplier_groups = sorted(
        groups.values(),
        key=lambda group: (
            group["supplier"].get("_id") is None,
            str(group["supplier"].get("name", "")).lower(),
        ),
    )
    estimated_total = money(sum(group["estimatedTotal"] for group in supplier_groups))
    return {
        "generatedAt": now_utc(),
        "store": {
            "name": os.getenv("POS_STORE_NAME", "Kodevia POS"),
            "address": os.getenv("POS_STORE_ADDRESS", "Sucursal principal"),
            "phone": os.getenv("POS_STORE_PHONE", ""),
        },
        "lowStockCount": len(products),
        "supplierCount": sum(
            1 for group in supplier_groups if group["supplier"].get("_id") is not None
        ),
        "unassignedCount": unassigned_count,
        "estimatedTotal": estimated_total,
        "suppliers": supplier_groups,
    }


def ensure_indexes() -> None:
    db.users.create_index([("username", ASCENDING)], unique=True)
    db.users.create_index([("managedBy", ASCENDING)])
    db.users.create_index([("role", ASCENDING), ("active", ASCENDING)])
    db.products.create_index([("sku", ASCENDING)], unique=True)
    db.products.create_index([("barcode", ASCENDING)])
    db.products.create_index([("name", ASCENDING)])
    db.products.create_index([("supplierId", ASCENDING)])
    db.suppliers.create_index([("name", ASCENDING)])
    db.suppliers.create_index([("active", ASCENDING)])
    db.sales.create_index([("folio", ASCENDING)], unique=True)
    db.sales.create_index([("createdAt", ASCENDING)])
    db.sales.create_index([("status", ASCENDING), ("createdAt", ASCENDING)])
    db.sales.create_index([("businessDate", ASCENDING)])
    db.sales.create_index([("cashier.id", ASCENDING), ("createdAt", ASCENDING)])
    db.cash_closures.create_index([("businessDate", ASCENDING)])
    db.cash_closures.create_index([("userId", ASCENDING), ("businessDate", ASCENDING)], unique=True)


def seed_data() -> None:
    if db.users.count_documents({}) == 0:
        db.users.insert_one(
            {
                "username": "admin",
                "passwordHash": generate_password_hash("admin123"),
                "name": "Administrador",
                "role": "admin",
                "active": True,
                "managedBy": None,
                "createdAt": now_utc(),
                "updatedAt": now_utc(),
            }
        )
    else:
        db.users.update_many(
            {"role": "admin", "managedBy": {"$exists": False}},
            {"$set": {"managedBy": None, "updatedAt": now_utc()}},
        )

    if db.products.count_documents({}) == 0:
        defaults = [
            {
                "sku": "7501055300075",
                "barcode": "7501055300075",
                "name": "Coca-Cola 600 ml",
                "category": "Bebidas",
                "unit": "PZA",
                "type": "PRODUCTO",
                "price": 18,
                "cost": 12,
                "stock": 35,
                "minStock": 8,
                "taxRate": 0,
                "quickSale": True,
                "active": True,
            },
            {
                "sku": "7501000111111",
                "barcode": "7501000111111",
                "name": "Sabritas Original 45 g",
                "category": "Botanas",
                "unit": "PZA",
                "type": "PRODUCTO",
                "price": 17,
                "cost": 10,
                "stock": 22,
                "minStock": 6,
                "taxRate": 0,
                "quickSale": True,
                "active": True,
            },
            {
                "sku": "PAN001",
                "barcode": "PAN001",
                "name": "Pan dulce pieza",
                "category": "Panadería",
                "unit": "PZA",
                "type": "PRODUCTO",
                "price": 12,
                "cost": 7,
                "stock": 80,
                "minStock": 15,
                "taxRate": 0,
                "quickSale": True,
                "active": True,
            },
            {
                "sku": "MANZANA",
                "barcode": "MANZANA",
                "name": "Manzana por kilogramo",
                "category": "Frutas",
                "unit": "KG",
                "type": "PESABLE",
                "price": 42,
                "cost": 29,
                "stock": 18.5,
                "minStock": 4,
                "taxRate": 0,
                "quickSale": True,
                "active": True,
            },
            {
                "sku": "SERV001",
                "barcode": "SERV001",
                "name": "Servicio técnico básico",
                "category": "Servicios",
                "unit": "SERV",
                "type": "SERVICIO",
                "price": 250,
                "cost": 0,
                "stock": None,
                "minStock": 0,
                "taxRate": 0,
                "quickSale": True,
                "active": True,
            },
        ]
        timestamp = now_utc()
        for product in defaults:
            product["createdAt"] = timestamp
            product["updatedAt"] = timestamp
        db.products.insert_many(defaults)

    db.products.update_many(
        {"supplierId": {"$exists": False}},
        {"$set": {"supplierId": None}},
    )
    db.products.update_many(
        {"supplierSku": {"$exists": False}},
        {"$set": {"supplierSku": ""}},
    )
    db.products.update_many(
        {"targetStock": {"$exists": False}},
        {"$set": {"targetStock": None}},
    )


def clean_supplier_payload(payload: dict[str, Any], *, partial: bool = False) -> dict[str, Any] | tuple[str, int]:
    cleaned: dict[str, Any] = {}
    for field in ["name", "contactName", "email", "phone", "address", "notes"]:
        if field in payload:
            value = payload.get(field, "")
            cleaned[field] = "" if value is None else str(value).strip()

    if "email" in cleaned:
        cleaned["email"] = cleaned["email"].lower()
    if "active" in payload:
        cleaned["active"] = parse_bool(payload.get("active"), default=True)

    if not partial:
        if not cleaned.get("name"):
            return "El nombre del proveedor es obligatorio.", 400
        cleaned.setdefault("contactName", "")
        cleaned.setdefault("email", "")
        cleaned.setdefault("phone", "")
        cleaned.setdefault("address", "")
        cleaned.setdefault("notes", "")
        cleaned.setdefault("active", True)
    elif "name" in cleaned and not cleaned["name"]:
        return "El nombre del proveedor es obligatorio.", 400

    cleaned["updatedAt"] = now_utc()
    return cleaned


def clean_product_payload(payload: dict[str, Any], *, partial: bool = False) -> dict[str, Any] | tuple[str, int]:
    cleaned: dict[str, Any] = {}

    string_fields = ["sku", "barcode", "name", "category", "supplierSku"]
    for field in string_fields:
        if field in payload:
            value = payload.get(field, "")
            cleaned[field] = "" if value is None else str(value).strip()

    if "sku" in cleaned:
        cleaned["sku"] = cleaned["sku"].upper()
    if "barcode" in cleaned:
        cleaned["barcode"] = cleaned["barcode"].upper()

    if "type" in payload:
        product_type = str(payload["type"]).upper()
        if product_type not in PRODUCT_TYPES:
            return "Tipo de producto inválido.", 400
        cleaned["type"] = product_type

    if "unit" in payload:
        unit = str(payload["unit"]).upper()
        if unit not in UNITS:
            return "Unidad inválida.", 400
        cleaned["unit"] = unit

    for field in ["price", "cost", "taxRate"]:
        if field in payload:
            cleaned[field] = money(payload.get(field))

    for field in ["stock", "minStock"]:
        if field in payload:
            cleaned[field] = None if payload.get(field) is None else quantity(payload.get(field))

    if "targetStock" in payload:
        try:
            cleaned["targetStock"] = (
                None if payload.get("targetStock") in {None, ""} else quantity(payload.get("targetStock"))
            )
        except (TypeError, ValueError):
            return "El stock objetivo debe ser un numero valido.", 400

    if "supplierId" in payload:
        supplier_id = payload.get("supplierId")
        if supplier_id is None or supplier_id == "":
            cleaned["supplierId"] = None
        else:
            supplier_id = str(supplier_id).strip()
            if not ObjectId.is_valid(supplier_id):
                return "ID de proveedor invalido.", 400
            supplier_object_id = ObjectId(supplier_id)
            if not db.suppliers.find_one({"_id": supplier_object_id}, {"_id": 1}):
                return "Proveedor no encontrado.", 404
            cleaned["supplierId"] = supplier_object_id

    if "quickSale" in payload:
        cleaned["quickSale"] = bool(payload["quickSale"])

    if "active" in payload:
        cleaned["active"] = bool(payload["active"])

    if not partial:
        required = ["sku", "barcode", "name", "unit", "type", "price"]
        missing = [field for field in required if not cleaned.get(field) and cleaned.get(field) != 0]
        if missing:
            return f"Faltan campos obligatorios: {', '.join(missing)}.", 400

        cleaned.setdefault("category", "General")
        cleaned.setdefault("cost", 0)
        cleaned.setdefault("stock", None if cleaned.get("type") == "SERVICIO" else 0)
        cleaned.setdefault("minStock", 0)
        cleaned.setdefault("taxRate", 0)
        cleaned.setdefault("quickSale", False)
        cleaned.setdefault("active", True)
        cleaned.setdefault("supplierId", None)
        cleaned.setdefault("supplierSku", "")
        cleaned.setdefault("targetStock", None)

    if "price" in cleaned and cleaned["price"] < 0:
        return "El precio no puede ser negativo.", 400
    if "stock" in cleaned and cleaned["stock"] is not None and cleaned["stock"] < 0:
        return "El stock no puede ser negativo.", 400
    if "targetStock" in cleaned and cleaned["targetStock"] is not None and cleaned["targetStock"] < 0:
        return "El stock objetivo no puede ser negativo.", 400

    cleaned["updatedAt"] = now_utc()
    return cleaned


PRODUCT_IMPORT_ALIASES = {
    "sku": "sku",
    "codigo": "barcode",
    "código": "barcode",
    "codigobarras": "barcode",
    "codigo_barras": "barcode",
    "barcode": "barcode",
    "nombre": "name",
    "name": "name",
    "producto": "name",
    "categoria": "category",
    "categoría": "category",
    "category": "category",
    "unidad": "unit",
    "unit": "unit",
    "tipo": "type",
    "type": "type",
    "precio": "price",
    "price": "price",
    "costo": "cost",
    "cost": "cost",
    "stock": "stock",
    "inventario": "stock",
    "stockminimo": "minStock",
    "stock_minimo": "minStock",
    "stock_minimo": "minStock",
    "minstock": "minStock",
    "impuesto": "taxRate",
    "taxrate": "taxRate",
    "rapido": "quickSale",
    "quick": "quickSale",
    "quicksale": "quickSale",
    "activo": "active",
    "active": "active",
    "supplierid": "supplierId",
    "supplier_id": "supplierId",
    "proveedorid": "supplierId",
    "proveedor_id": "supplierId",
    "idproveedor": "supplierId",
    "suppliersku": "supplierSku",
    "supplier_sku": "supplierSku",
    "skuproveedor": "supplierSku",
    "sku_proveedor": "supplierSku",
    "targetstock": "targetStock",
    "target_stock": "targetStock",
    "stockobjetivo": "targetStock",
    "stock_objetivo": "targetStock",
}


def normalize_import_key(key: Any) -> str:
    normalized = str(key or "").strip().lower()
    normalized = "".join(
        char for char in unicodedata.normalize("NFKD", normalized) if not unicodedata.combining(char)
    )
    normalized = normalized.replace(" ", "").replace("-", "_")
    return PRODUCT_IMPORT_ALIASES.get(normalized, normalized)


def product_payload_from_csv_row(row: dict[str, Any]) -> dict[str, Any]:
    payload: dict[str, Any] = {}
    for key, value in row.items():
        field = normalize_import_key(key)
        if field not in {
            "sku",
            "barcode",
            "name",
            "category",
            "unit",
            "type",
            "price",
            "cost",
            "stock",
            "minStock",
            "taxRate",
            "quickSale",
            "active",
            "supplierId",
            "supplierSku",
            "targetStock",
        }:
            continue

        if isinstance(value, str):
            value = value.strip()
        if value == "":
            continue

        if field in {"quickSale", "active"}:
            payload[field] = parse_bool(value, default=field == "active")
        else:
            payload[field] = value

    if payload.get("sku") and not payload.get("barcode"):
        payload["barcode"] = payload["sku"]
    if payload.get("type") and not payload.get("unit"):
        product_type = str(payload.get("type")).upper()
        payload["unit"] = "KG" if product_type == "PESABLE" else "SERV" if product_type == "SERVICIO" else "PZA"
    return payload


def find_product_by_code(code: str) -> dict[str, Any] | None:
    normalized = code.strip().upper()
    return db.products.find_one(
        {
            "active": True,
            "$or": [
                {"sku": normalized},
                {"barcode": normalized},
            ],
        }
    )


def next_folio() -> str:
    today = now_utc().strftime("%Y%m%d")
    key = f"sale-{today}"
    counter = db.counters.find_one_and_update(
        {"_id": key},
        {"$inc": {"sequence": 1}},
        upsert=True,
        return_document=ReturnDocument.AFTER,
    )
    return f"POS-{today}-{counter['sequence']:04d}"


def create_app() -> Flask:
    app = Flask(__name__)
    CORS(app, resources={r"/api/*": {"origins": os.getenv("POS_CORS_ORIGINS", "*")}})

    ensure_indexes()
    seed_data()

    @app.get("/")
    def index():
        return api_response(
            {
                "name": "PosProd API",
                "database": DB_NAME,
                "health": "/api/health",
                "defaultUser": "admin",
            }
        )

    @app.get("/api/health")
    def health():
        db.command("ping")
        return api_response({"status": "ok", "database": DB_NAME, "time": now_utc()})

    @app.post("/api/auth/login")
    def login():
        payload = request.get_json(silent=True) or {}
        username = str(payload.get("username", "")).strip().lower()
        password = str(payload.get("password", ""))

        user = db.users.find_one({"username": username, "active": True})
        if not user or not check_password_hash(user["passwordHash"], password):
            return fail("Usuario o contraseña incorrectos.", 401)

        return api_response({"token": token_for(user), "user": public_user(user)})

    @app.get("/api/auth/me")
    @require_auth
    def me():
        user = request.user
        return api_response(public_user(user))

    @app.post("/api/auth/register")
    @require_role("admin")
    def register_user():
        payload = request.get_json(silent=True) or {}
        username = str(payload.get("username", "")).strip().lower()
        password = str(payload.get("password", ""))
        name = str(payload.get("name", username)).strip()
        role = str(payload.get("role", "cashier")).strip().lower()

        if not username or len(password) < 6:
            return fail("Usuario y contraseña de mínimo 6 caracteres son obligatorios.")
        if role not in {"admin", "manager", "cashier"}:
            return fail("Rol inválido.")

        doc = {
            "username": username,
            "passwordHash": generate_password_hash(password),
            "name": name,
            "role": role,
            "active": True,
            "managedBy": None if role == "admin" else request.user["_id"],
            "createdAt": now_utc(),
            "updatedAt": now_utc(),
        }
        try:
            result = db.users.insert_one(doc)
        except DuplicateKeyError:
            return fail("Ese usuario ya existe.", 409)

        user = db.users.find_one({"_id": result.inserted_id})
        return api_response(public_user(user), 201)

    @app.get("/api/users")
    @require_role("admin", "manager")
    def list_users():
        include_inactive = request.args.get("includeInactive") == "1"
        filters = managed_user_filter(request.user, include_self=True)
        if not include_inactive:
            filters = {"$and": [filters, {"active": True}]} if filters else {"active": True}

        users = list(db.users.find(filters).sort([("role", ASCENDING), ("name", ASCENDING)]))
        return api_response([public_user(user) for user in users])

    @app.post("/api/users")
    @require_role("admin", "manager")
    def create_user():
        payload = request.get_json(silent=True) or {}
        username = str(payload.get("username", "")).strip().lower()
        password = str(payload.get("password", ""))
        name = str(payload.get("name", username)).strip()
        role = str(payload.get("role", "cashier")).strip().lower()

        if not username or len(password) < 6:
            return fail("Usuario y contrasena de minimo 6 caracteres son obligatorios.")
        if role not in {"admin", "manager", "cashier"}:
            return fail("Rol invalido.")
        if request.user.get("role") != "admin" and role != "cashier":
            return fail("Solo el admin puede crear administradores o encargados.", 403)

        managed_by = None if role == "admin" else request.user["_id"]
        if request.user.get("role") == "admin" and payload.get("managedBy"):
            manager_id = str(payload.get("managedBy"))
            if not ObjectId.is_valid(manager_id):
                return fail("Responsable invalido.", 400)
            manager = db.users.find_one({"_id": ObjectId(manager_id), "active": True})
            if not manager:
                return fail("Responsable no encontrado.", 404)
            managed_by = manager["_id"]

        doc = {
            "username": username,
            "passwordHash": generate_password_hash(password),
            "name": name or username,
            "role": role,
            "active": bool(payload.get("active", True)),
            "managedBy": managed_by,
            "createdAt": now_utc(),
            "updatedAt": now_utc(),
        }
        try:
            result = db.users.insert_one(doc)
        except DuplicateKeyError:
            return fail("Ese usuario ya existe.", 409)

        user = db.users.find_one({"_id": result.inserted_id})
        return api_response(public_user(user), 201)

    @app.put("/api/users/<user_id>")
    @require_role("admin", "manager")
    def update_user(user_id: str):
        if not ObjectId.is_valid(user_id):
            return fail("ID de usuario invalido.", 400)

        target = db.users.find_one({"_id": ObjectId(user_id)})
        if not target:
            return fail("Usuario no encontrado.", 404)
        if not can_manage_user(request.user, target):
            return fail("No tienes permiso para editar este usuario.", 403)

        payload = request.get_json(silent=True) or {}
        changes: dict[str, Any] = {"updatedAt": now_utc()}

        if "name" in payload:
            changes["name"] = str(payload.get("name", "")).strip() or target["username"]
        if "active" in payload:
            if target["_id"] == request.user["_id"] and payload.get("active") is False:
                return fail("No puedes desactivar tu propio usuario.", 409)
            changes["active"] = bool(payload.get("active"))
        if "password" in payload and payload.get("password"):
            password = str(payload.get("password", ""))
            if len(password) < 6:
                return fail("La contrasena debe tener minimo 6 caracteres.")
            changes["passwordHash"] = generate_password_hash(password)
        if "role" in payload:
            role = str(payload.get("role", target.get("role", "cashier"))).strip().lower()
            if role not in {"admin", "manager", "cashier"}:
                return fail("Rol invalido.")
            if request.user.get("role") != "admin":
                return fail("Solo el admin puede cambiar roles.", 403)
            changes["role"] = role
            if role == "admin":
                changes["managedBy"] = None
            elif not target.get("managedBy"):
                changes["managedBy"] = request.user["_id"]

        if "managedBy" in payload and request.user.get("role") == "admin":
            manager_id = payload.get("managedBy")
            if manager_id:
                if not ObjectId.is_valid(str(manager_id)):
                    return fail("Responsable invalido.", 400)
                manager = db.users.find_one({"_id": ObjectId(str(manager_id)), "active": True})
                if not manager:
                    return fail("Responsable no encontrado.", 404)
                changes["managedBy"] = manager["_id"]
            else:
                changes["managedBy"] = None

        user = db.users.find_one_and_update(
            {"_id": target["_id"]},
            {"$set": changes},
            return_document=ReturnDocument.AFTER,
        )
        return api_response(public_user(user))

    @app.get("/api/suppliers")
    @require_role("admin", "manager")
    def list_suppliers():
        include_inactive = request.args.get("includeInactive") == "1"
        filters: dict[str, Any] = {}
        if not include_inactive:
            filters["active"] = True

        suppliers = list(db.suppliers.find(filters).sort([("name", ASCENDING)]).limit(500))
        return api_response(suppliers)

    @app.post("/api/suppliers")
    @require_role("admin", "manager")
    def create_supplier():
        payload = request.get_json(silent=True) or {}
        cleaned = clean_supplier_payload(payload)
        if isinstance(cleaned, tuple):
            return fail(cleaned[0], cleaned[1])

        cleaned["createdAt"] = now_utc()
        result = db.suppliers.insert_one(cleaned)
        supplier = db.suppliers.find_one({"_id": result.inserted_id})
        return api_response(supplier, 201)

    @app.put("/api/suppliers/<supplier_id>")
    @require_role("admin", "manager")
    def update_supplier(supplier_id: str):
        if not ObjectId.is_valid(supplier_id):
            return fail("ID de proveedor invalido.", 400)

        supplier_object_id = ObjectId(supplier_id)
        if not db.suppliers.find_one({"_id": supplier_object_id}, {"_id": 1}):
            return fail("Proveedor no encontrado.", 404)

        cleaned = clean_supplier_payload(request.get_json(silent=True) or {}, partial=True)
        if isinstance(cleaned, tuple):
            return fail(cleaned[0], cleaned[1])

        supplier = db.suppliers.find_one_and_update(
            {"_id": supplier_object_id},
            {"$set": cleaned},
            return_document=ReturnDocument.AFTER,
        )
        return api_response(supplier)

    @app.post("/api/cash-closures")
    @require_auth
    def create_cash_closure():
        payload = request.get_json(silent=True) or {}
        target_user = request.user

        requested_user_id = payload.get("userId")
        if requested_user_id:
            if not ObjectId.is_valid(str(requested_user_id)):
                return fail("ID de usuario invalido.", 400)
            target_user = db.users.find_one({"_id": ObjectId(str(requested_user_id)), "active": True})
            if not target_user:
                return fail("Usuario no encontrado.", 404)
            if request.user.get("role") == "cashier" and target_user["_id"] != request.user["_id"]:
                return fail("Solo puedes cerrar tu propia caja.", 403)
            if request.user.get("role") != "cashier" and not can_manage_user(request.user, target_user):
                return fail("No tienes permiso para cerrar la caja de este usuario.", 403)

        if "declaredCash" not in payload:
            return fail("Captura el efectivo contado para cerrar caja.")

        try:
            closure_doc = build_cash_closure(target_user, payload, request.user)
        except ValueError as exc:
            return fail(str(exc), 400)

        closure = db.cash_closures.find_one_and_update(
            {"userId": target_user["_id"], "businessDate": closure_doc["businessDate"]},
            {"$set": closure_doc, "$setOnInsert": {"createdAt": now_utc()}},
            upsert=True,
            return_document=ReturnDocument.AFTER,
        )
        return api_response(closure, 201)

    @app.get("/api/cash-closures")
    @require_role("admin", "manager")
    def list_cash_closures():
        filters: dict[str, Any] = {}
        if request.args.get("date"):
            filters["businessDate"] = str(request.args.get("date"))
        if request.args.get("userId"):
            user_id = str(request.args.get("userId"))
            if not ObjectId.is_valid(user_id):
                return fail("ID de usuario invalido.", 400)
            filters["userId"] = ObjectId(user_id)

        if request.user.get("role") != "admin":
            ids = manageable_user_ids(request.user, include_self=True)
            requested = filters.get("userId")
            if isinstance(requested, ObjectId):
                if requested not in ids:
                    return fail("No tienes permiso para ver cortes de este usuario.", 403)
            else:
                filters["userId"] = {"$in": ids}

        closures = list(db.cash_closures.find(filters).sort([("closedAt", -1)]).limit(120))
        return api_response(closures)

    @app.get("/api/reports/sales-statistics")
    @require_role("admin", "manager")
    def get_sales_statistics():
        try:
            from_date, to_date, start, end = sales_statistics_bounds(
                request.args.get("from"),
                request.args.get("to"),
            )
        except ValueError as exc:
            return fail(str(exc), 400)

        scoped_user_ids = (
            manageable_user_ids(request.user, include_self=True)
            if request.user.get("role") != "admin"
            else None
        )
        sales = list(
            db.sales.find(sales_filters(start, end, user_ids=scoped_user_ids)).sort([("createdAt", -1)])
        )
        total_sales = len(sales)
        return api_response(
            {
                "range": {
                    "from": from_date.isoformat(),
                    "to": to_date.isoformat(),
                    "days": (to_date - from_date).days + 1,
                    "timezone": business_timezone_name(),
                },
                "summary": summarize_sales_records(sales),
                "series": sales_series(sales, from_date, to_date),
                "sales": sales[:500],
                "totalSales": total_sales,
                "truncated": total_sales > 500,
            }
        )

    @app.get("/api/reports/low-stock-orders")
    @require_role("admin", "manager")
    def get_low_stock_orders():
        return api_response(low_stock_order_report())

    @app.get("/api/reports/daily-cash")
    @require_role("admin", "manager")
    def get_daily_cash_report():
        try:
            report = daily_cash_report(request.args.get("date"), request.user)
        except ValueError as exc:
            return fail(str(exc), 400)
        return api_response(report)

    @app.get("/api/reports/cash-closures/<closure_id>/print")
    @require_auth
    def get_cash_closure_print_report(closure_id: str):
        if not ObjectId.is_valid(closure_id):
            return fail("ID de corte invalido.", 400)

        closure = db.cash_closures.find_one({"_id": ObjectId(closure_id)})
        if not closure:
            return fail("Corte no encontrado.", 404)

        if request.user.get("role") == "cashier" and closure.get("userId") != request.user["_id"]:
            return fail("Solo puedes imprimir tu propio corte.", 403)
        if request.user.get("role") != "cashier":
            target = db.users.find_one({"_id": closure.get("userId")})
            if target and not can_manage_user(request.user, target):
                return fail("No tienes permiso para imprimir este corte.", 403)

        return api_response(closure_print_report(closure))

    @app.get("/api/reports/daily-cash/print")
    @require_role("admin", "manager")
    def get_daily_cash_print_report():
        try:
            business_date, start, end = business_day_bounds(request.args.get("date"))
            report = daily_cash_report(business_date, request.user)
        except ValueError as exc:
            return fail(str(exc), 400)

        user_ids = manageable_user_ids(request.user, include_self=True) if request.user.get("role") != "admin" else None
        sales = detailed_sales(start, end, user_ids=user_ids)
        closure_reports = [closure_print_report(closure) for closure in report["closures"]]

        return api_response(
            {
                "businessDate": business_date,
                "generatedAt": now_utc(),
                "store": {
                    "name": os.getenv("POS_STORE_NAME", "Kodevia POS"),
                    "address": os.getenv("POS_STORE_ADDRESS", "Sucursal principal"),
                    "phone": os.getenv("POS_STORE_PHONE", ""),
                },
                "report": report,
                "sales": sales,
                "payments": payment_breakdown_from_sales(sales),
                "products": product_sales_breakdown(sales),
                "closureReports": closure_reports,
            }
        )

    @app.get("/api/admin/dashboard")
    @require_role("admin", "manager")
    def admin_dashboard():
        try:
            business_date, today_start, today_end = business_day_bounds(request.args.get("date"))
            _, yesterday_start, yesterday_end = business_day_bounds(
                (datetime.strptime(business_date, "%Y-%m-%d").date() - timedelta(days=1)).isoformat()
            )
            _, month_start, _ = month_bounds(business_date)
        except ValueError as exc:
            return fail(str(exc), 400)

        scoped_user_ids = (
            manageable_user_ids(request.user, include_self=True)
            if request.user.get("role") != "admin"
            else None
        )
        today_sales = summarize_sales(today_start, today_end, user_ids=scoped_user_ids)
        yesterday_sales = summarize_sales(yesterday_start, yesterday_end, user_ids=scoped_user_ids)
        month_sales = summarize_sales(month_start, today_end, user_ids=scoped_user_ids)

        products = list(db.products.find({"active": True}))
        stocked_products = [
            product
            for product in products
            if product.get("type") != "SERVICIO" and product.get("stock") is not None
        ]
        low_stock = [
            product
            for product in stocked_products
            if quantity(product.get("stock")) <= quantity(product.get("minStock"))
        ]
        low_stock.sort(key=lambda product: quantity(product.get("stock")) - quantity(product.get("minStock")))
        inventory_value = money(
            sum(quantity(product.get("stock")) * money(product.get("cost") or product.get("price")) for product in stocked_products)
        )

        user_filter: dict[str, Any] = {"active": True, "role": {"$ne": "admin"}}
        if request.user.get("role") != "admin":
            user_filter["_id"] = {"$in": manageable_user_ids(request.user, include_self=True)}
        people = list(db.users.find(user_filter).sort([("name", ASCENDING)]))

        daily_report = daily_cash_report(business_date, request.user)
        recent_closures = list(db.cash_closures.find({}).sort([("closedAt", -1)]).limit(6))
        if request.user.get("role") != "admin":
            ids = manageable_user_ids(request.user, include_self=True)
            recent_closures = list(
                db.cash_closures.find({"userId": {"$in": ids}}).sort([("closedAt", -1)]).limit(6)
            )

        return api_response(
            {
                "businessDate": business_date,
                "generatedAt": now_utc(),
                "today": today_sales,
                "yesterday": yesterday_sales,
                "month": month_sales,
                "inventory": {
                    "activeProducts": len(products),
                    "stockedProducts": len(stocked_products),
                    "lowStockCount": len(low_stock),
                    "inventoryValue": inventory_value,
                    "lowStock": low_stock[:8],
                },
                "people": {
                    "activeUsers": len(people),
                    "cashiers": len([user for user in people if user.get("role") == "cashier"]),
                    "managers": len([user for user in people if user.get("role") == "manager"]),
                    "pendingClosures": daily_report["pendingUsers"],
                    "closedToday": daily_report["totals"]["closedCount"],
                    "shortageToday": daily_report["totals"]["shortage"],
                    "surplusToday": daily_report["totals"]["surplus"],
                },
                "closures": {
                    "today": daily_report,
                    "recent": recent_closures,
                },
            }
        )

    @app.get("/api/products")
    @require_auth
    def list_products():
        query_text = str(request.args.get("q", "")).strip()
        only_quick = request.args.get("quick") == "1"
        low_stock = request.args.get("lowStock") == "1"
        include_inactive = request.args.get("includeInactive") == "1"

        filters: dict[str, Any] = {}
        if not include_inactive:
            filters["active"] = True
        if only_quick:
            filters["quickSale"] = True
        if query_text:
            filters["$or"] = [
                {"name": {"$regex": query_text, "$options": "i"}},
                {"sku": {"$regex": query_text, "$options": "i"}},
                {"barcode": {"$regex": query_text, "$options": "i"}},
                {"category": {"$regex": query_text, "$options": "i"}},
            ]
        if low_stock:
            filters["$expr"] = {
                "$and": [
                    {"$ne": ["$stock", None]},
                    {"$lte": ["$stock", "$minStock"]},
                ]
            }

        products = list(db.products.find(filters).sort([("name", ASCENDING)]).limit(250))
        return api_response(products)

    @app.post("/api/products")
    @require_role("admin", "manager")
    def create_product():
        payload = request.get_json(silent=True) or {}
        cleaned = clean_product_payload(payload)
        if isinstance(cleaned, tuple):
            return fail(cleaned[0], cleaned[1])

        cleaned["createdAt"] = now_utc()
        try:
            result = db.products.insert_one(cleaned)
        except DuplicateKeyError:
            return fail("Ya existe un producto con ese SKU.", 409)

        product = db.products.find_one({"_id": result.inserted_id})
        return api_response(product, 201)

    @app.post("/api/products/import")
    @require_role("admin", "manager")
    def import_products():
        uploaded = request.files.get("file")
        if not uploaded:
            return fail("Sube un archivo CSV.", 400)

        filename = (uploaded.filename or "").lower()
        if not filename.endswith(".csv"):
            return fail("Por ahora la importacion masiva acepta CSV. En Excel usa Guardar como CSV.", 400)

        content = uploaded.read()
        try:
            text = content.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = content.decode("latin-1")

        if not text.strip():
            return fail("El CSV esta vacio.", 400)

        sample = text[:2048]
        try:
            dialect = csv.Sniffer().sniff(sample, delimiters=",;|\t")
        except csv.Error:
            dialect = csv.excel

        reader = csv.DictReader(io.StringIO(text), dialect=dialect)
        if not reader.fieldnames:
            return fail("El CSV no tiene encabezados.", 400)

        created = 0
        updated = 0
        skipped = 0
        errors: list[dict[str, Any]] = []
        imported_products: list[dict[str, Any]] = []

        for index, row in enumerate(reader, start=2):
            if index > 1002:
                skipped += 1
                errors.append({"row": index, "error": "Limite de 1000 productos por importacion."})
                continue
            if not any(str(value or "").strip() for value in row.values()):
                skipped += 1
                continue

            payload = product_payload_from_csv_row(row)
            cleaned = clean_product_payload(payload)
            if isinstance(cleaned, tuple):
                skipped += 1
                errors.append({"row": index, "error": cleaned[0]})
                continue

            existing = db.products.find_one({"sku": cleaned["sku"]})
            try:
                if existing:
                    for optional_field in ["supplierId", "supplierSku", "targetStock"]:
                        if optional_field not in payload:
                            cleaned.pop(optional_field, None)
                    product = db.products.find_one_and_update(
                        {"_id": existing["_id"]},
                        {"$set": cleaned},
                        return_document=ReturnDocument.AFTER,
                    )
                    updated += 1
                else:
                    cleaned["createdAt"] = now_utc()
                    result = db.products.insert_one(cleaned)
                    product = db.products.find_one({"_id": result.inserted_id})
                    created += 1
                if product and len(imported_products) < 20:
                    imported_products.append(product)
            except DuplicateKeyError:
                skipped += 1
                errors.append({"row": index, "error": "SKU o codigo duplicado."})

        return api_response(
            {
                "created": created,
                "updated": updated,
                "skipped": skipped,
                "errors": errors[:30],
                "sample": imported_products,
            },
            201,
        )

    @app.get("/api/products/lookup/<code>")
    @require_auth
    def lookup_product(code: str):
        product = find_product_by_code(code)
        if not product:
            return fail("Producto no encontrado.", 404)
        return api_response(product)

    @app.put("/api/products/<product_id>")
    @require_role("admin", "manager")
    def update_product(product_id: str):
        if not ObjectId.is_valid(product_id):
            return fail("ID de producto inválido.", 400)

        cleaned = clean_product_payload(request.get_json(silent=True) or {}, partial=True)
        if isinstance(cleaned, tuple):
            return fail(cleaned[0], cleaned[1])

        try:
            product = db.products.find_one_and_update(
                {"_id": ObjectId(product_id)},
                {"$set": cleaned},
                return_document=ReturnDocument.AFTER,
            )
        except DuplicateKeyError:
            return fail("Ya existe un producto con ese SKU.", 409)

        if not product:
            return fail("Producto no encontrado.", 404)
        return api_response(product)

    @app.delete("/api/products/<product_id>")
    @require_role("admin", "manager")
    def deactivate_product(product_id: str):
        if not ObjectId.is_valid(product_id):
            return fail("ID de producto inválido.", 400)

        product = db.products.find_one_and_update(
            {"_id": ObjectId(product_id)},
            {"$set": {"active": False, "updatedAt": now_utc()}},
            return_document=ReturnDocument.AFTER,
        )
        if not product:
            return fail("Producto no encontrado.", 404)
        return api_response(product)

    @app.post("/api/sales")
    @require_auth
    def create_sale():
        payload = request.get_json(silent=True) or {}
        raw_items = payload.get("items") or []
        if not raw_items:
            return fail("La venta no tiene productos.")

        sale_items = []
        subtotal = 0.0

        for raw_item in raw_items:
            product_id = str(raw_item.get("productId", ""))
            if not ObjectId.is_valid(product_id):
                return fail("Hay un producto inválido en la venta.")

            product = db.products.find_one({"_id": ObjectId(product_id), "active": True})
            if not product:
                return fail("Uno de los productos ya no está disponible.", 404)

            qty = quantity(raw_item.get("quantity"))
            if qty <= 0:
                return fail(f"Cantidad inválida para {product['name']}.")

            stock = product.get("stock")
            if product.get("type") != "SERVICIO" and stock is not None and qty > float(stock):
                return fail(f"Stock insuficiente para {product['name']}. Disponible: {stock}.", 409)

            unit_price = money(product.get("price"))
            line_total = money(qty * unit_price)
            subtotal = money(subtotal + line_total)
            sale_items.append(
                {
                    "productId": product["_id"],
                    "sku": product.get("sku"),
                    "barcode": product.get("barcode"),
                    "name": product.get("name"),
                    "quantity": qty,
                    "unit": product.get("unit"),
                    "type": product.get("type"),
                    "unitPrice": unit_price,
                    "total": line_total,
                }
            )

        discount = money(payload.get("discount"))
        tax = money(payload.get("tax"))
        total = money(max(subtotal - discount + tax, 0))

        payment = payload.get("payment") or {}
        method = str(payment.get("method", "EFECTIVO")).upper()
        if method not in PAYMENT_METHODS:
            return fail("Método de pago inválido.")
        received = money(payment.get("received") if method == "EFECTIVO" else total)
        if method == "EFECTIVO" and received < total:
            return fail("El monto recibido es menor al total.", 409)

        for item in sale_items:
            product = db.products.find_one({"_id": item["productId"]})
            if product and product.get("type") != "SERVICIO" and product.get("stock") is not None:
                db.products.update_one(
                    {"_id": item["productId"]},
                    {"$inc": {"stock": -item["quantity"]}, "$set": {"updatedAt": now_utc()}},
                )

        user = request.user
        sale = {
            "folio": next_folio(),
            "items": sale_items,
            "subtotal": subtotal,
            "discount": discount,
            "tax": tax,
            "total": total,
            "payment": {
                "method": method,
                "received": received,
                "change": money(max(received - total, 0)) if method == "EFECTIVO" else 0,
                "reference": str(payment.get("reference", "")).strip(),
            },
            "cashier": {
                "id": user["_id"],
                "name": user.get("name", user["username"]),
                "username": user["username"],
            },
            "status": "PAID",
            "notes": str(payload.get("notes", "")).strip(),
            "businessDate": local_now().date().isoformat(),
            "createdAt": now_utc(),
        }
        result = db.sales.insert_one(sale)
        sale = db.sales.find_one({"_id": result.inserted_id})
        return api_response(sale, 201)

    @app.get("/api/sales/recent")
    @require_auth
    def recent_sales():
        sales = list(db.sales.find({}).sort([("createdAt", -1)]).limit(30))
        return api_response(sales)

    @app.get("/api/sales/<sale_id>/ticket")
    @require_auth
    def get_ticket(sale_id: str):
        if not ObjectId.is_valid(sale_id):
            return fail("ID de venta inválido.", 400)

        sale = db.sales.find_one({"_id": ObjectId(sale_id)})
        if not sale:
            return fail("Venta no encontrada.", 404)

        ticket = {
            "store": {
                "name": os.getenv("POS_STORE_NAME", "Kodevia POS"),
                "address": os.getenv("POS_STORE_ADDRESS", "Sucursal principal"),
                "phone": os.getenv("POS_STORE_PHONE", ""),
            },
            "sale": sale,
            "footer": "Gracias por su compra",
        }
        return api_response(ticket)

    @app.post("/api/scale/read")
    @require_auth
    def scale_read():
        payload = request.get_json(silent=True) or {}
        gross = payload.get("grossWeight")
        tare = quantity(payload.get("tareWeight"))

        if gross is None:
            gross_value = round(random.uniform(0.150, 2.950), 3)
            stable = random.random() > 0.15
            source = "simulada"
        else:
            gross_value = quantity(gross)
            stable = True
            source = "manual"

        net = max(quantity(gross_value - tare), 0)
        return api_response(
            {
                "source": source,
                "grossWeight": gross_value,
                "tareWeight": tare,
                "netWeight": net,
                "unit": "KG",
                "stable": stable,
                "capturedAt": now_utc(),
            }
        )

    return app


app = create_app()


if __name__ == "__main__":
    app.run(host=os.getenv("POS_API_HOST", "127.0.0.1"), port=int(os.getenv("POS_API_PORT", "5000")), debug=True)
