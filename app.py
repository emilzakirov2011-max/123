from __future__ import annotations

import os
import sqlite3
from functools import wraps
from pathlib import Path
from typing import Optional

from flask import Flask, flash, g, redirect, render_template, request, session, url_for
from werkzeug.security import check_password_hash, generate_password_hash

BASE_DIR = Path(__file__).resolve().parent
DATABASE = BASE_DIR / "edem.db"


def create_app(test_config: Optional[dict] = None) -> Flask:
    app = Flask(__name__)
    app.config.update(
        SECRET_KEY=os.environ.get("SECRET_KEY", "dev-secret"),
        DATABASE=str(DATABASE),
    )

    if test_config:
        app.config.update(test_config)

    def get_db() -> sqlite3.Connection:
        if "db" not in g:
            g.db = sqlite3.connect(app.config["DATABASE"])
            g.db.row_factory = sqlite3.Row
        return g.db

    def close_db(_e=None) -> None:
        db = g.pop("db", None)
        if db is not None:
            db.close()

    def init_db() -> None:
        db = get_db()
        db.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                email TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                role TEXT NOT NULL CHECK(role IN ('passenger', 'driver', 'admin'))
            );

            CREATE TABLE IF NOT EXISTS rides (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                passenger_id INTEGER NOT NULL,
                driver_id INTEGER,
                from_address TEXT NOT NULL,
                to_address TEXT NOT NULL,
                distance_km REAL NOT NULL,
                fare REAL NOT NULL,
                status TEXT NOT NULL CHECK(status IN ('requested', 'accepted', 'in_progress', 'completed', 'cancelled')),
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY(passenger_id) REFERENCES users(id),
                FOREIGN KEY(driver_id) REFERENCES users(id)
            );
            """
        )
        db.commit()

    app.teardown_appcontext(close_db)

    @app.before_request
    def load_logged_in_user():
        user_id = session.get("user_id")
        if user_id is None:
            g.user = None
        else:
            g.user = get_db().execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()

    @app.context_processor
    def inject_helpers():
        return {"current_user": g.get("user")}

    def login_required(role: Optional[str] = None):
        def decorator(view):
            @wraps(view)
            def wrapped(*args, **kwargs):
                if g.user is None:
                    flash("Войдите в систему", "warning")
                    return redirect(url_for("login"))
                if role and g.user["role"] != role:
                    flash("Недостаточно прав", "danger")
                    return redirect(url_for("index"))
                return view(*args, **kwargs)

            return wrapped

        return decorator

    @app.route("/")
    def index():
        return render_template("index.html")

    @app.route("/register", methods=["GET", "POST"])
    def register():
        if request.method == "POST":
            name = request.form["name"].strip()
            email = request.form["email"].strip().lower()
            password = request.form["password"]
            role = request.form["role"]
            if not name or not email or not password:
                flash("Все поля обязательны", "danger")
            elif role not in {"passenger", "driver"}:
                flash("Некорректная роль", "danger")
            else:
                db = get_db()
                try:
                    db.execute(
                        "INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)",
                        (name, email, generate_password_hash(password), role),
                    )
                    db.commit()
                    flash("Регистрация успешна. Войдите в аккаунт.", "success")
                    return redirect(url_for("login"))
                except sqlite3.IntegrityError:
                    flash("Пользователь с таким email уже существует", "danger")
        return render_template("register.html")

    @app.route("/login", methods=["GET", "POST"])
    def login():
        if request.method == "POST":
            email = request.form["email"].strip().lower()
            password = request.form["password"]
            user = get_db().execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
            if user and check_password_hash(user["password_hash"], password):
                session.clear()
                session["user_id"] = user["id"]
                flash("Вы вошли в систему", "success")
                if user["role"] == "passenger":
                    return redirect(url_for("passenger_dashboard"))
                return redirect(url_for("driver_dashboard"))
            flash("Неверный логин или пароль", "danger")
        return render_template("login.html")

    @app.route("/logout")
    def logout():
        session.clear()
        flash("Вы вышли из системы", "info")
        return redirect(url_for("index"))

    @app.route("/passenger", methods=["GET", "POST"])
    @login_required(role="passenger")
    def passenger_dashboard():
        db = get_db()
        if request.method == "POST":
            from_address = request.form["from_address"].strip()
            to_address = request.form["to_address"].strip()
            try:
                distance_km = float(request.form["distance_km"])
            except ValueError:
                distance_km = 0

            if not from_address or not to_address or distance_km <= 0:
                flash("Заполните корректные данные поездки", "danger")
            else:
                fare = round(120 + distance_km * 35, 2)
                db.execute(
                    """
                    INSERT INTO rides (passenger_id, from_address, to_address, distance_km, fare, status)
                    VALUES (?, ?, ?, ?, ?, 'requested')
                    """,
                    (g.user["id"], from_address, to_address, distance_km, fare),
                )
                db.commit()
                flash(f"Поездка создана. Предварительная стоимость: {fare} ₽", "success")
                return redirect(url_for("passenger_dashboard"))

        rides = db.execute(
            """
            SELECT r.*, u.name as driver_name
            FROM rides r
            LEFT JOIN users u ON u.id = r.driver_id
            WHERE r.passenger_id = ?
            ORDER BY r.created_at DESC
            """,
            (g.user["id"],),
        ).fetchall()
        return render_template("passenger_dashboard.html", rides=rides)

    @app.route("/driver")
    @login_required(role="driver")
    def driver_dashboard():
        db = get_db()
        open_rides = db.execute(
            """
            SELECT r.*, u.name as passenger_name
            FROM rides r
            JOIN users u ON u.id = r.passenger_id
            WHERE r.status = 'requested'
            ORDER BY r.created_at ASC
            """
        ).fetchall()
        my_rides = db.execute(
            """
            SELECT r.*, u.name as passenger_name
            FROM rides r
            JOIN users u ON u.id = r.passenger_id
            WHERE r.driver_id = ?
            ORDER BY r.created_at DESC
            """,
            (g.user["id"],),
        ).fetchall()
        return render_template("driver_dashboard.html", open_rides=open_rides, my_rides=my_rides)

    @app.route("/ride/<int:ride_id>/accept", methods=["POST"])
    @login_required(role="driver")
    def accept_ride(ride_id: int):
        db = get_db()
        ride = db.execute("SELECT * FROM rides WHERE id = ?", (ride_id,)).fetchone()
        if not ride or ride["status"] != "requested":
            flash("Поездка недоступна", "warning")
            return redirect(url_for("driver_dashboard"))

        db.execute(
            "UPDATE rides SET driver_id = ?, status = 'accepted', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
            (g.user["id"], ride_id),
        )
        db.commit()
        flash("Вы приняли заказ", "success")
        return redirect(url_for("driver_dashboard"))

    @app.route("/ride/<int:ride_id>/status", methods=["POST"])
    @login_required(role="driver")
    def update_ride_status(ride_id: int):
        new_status = request.form.get("status")
        if new_status not in {"in_progress", "completed", "cancelled"}:
            flash("Некорректный статус", "danger")
            return redirect(url_for("driver_dashboard"))

        db = get_db()
        ride = db.execute("SELECT * FROM rides WHERE id = ?", (ride_id,)).fetchone()
        if not ride or ride["driver_id"] != g.user["id"]:
            flash("Поездка не найдена", "danger")
            return redirect(url_for("driver_dashboard"))

        db.execute(
            "UPDATE rides SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
            (new_status, ride_id),
        )
        db.commit()
        flash("Статус обновлен", "info")
        return redirect(url_for("driver_dashboard"))

    @app.route("/admin")
    @login_required(role="admin")
    def admin_dashboard():
        db = get_db()
        stats = {
            "users": db.execute("SELECT COUNT(*) as c FROM users").fetchone()["c"],
            "rides": db.execute("SELECT COUNT(*) as c FROM rides").fetchone()["c"],
            "completed": db.execute("SELECT COUNT(*) as c FROM rides WHERE status = 'completed'").fetchone()["c"],
            "revenue": db.execute("SELECT COALESCE(SUM(fare), 0) as s FROM rides WHERE status = 'completed'").fetchone()["s"],
        }
        return render_template("admin_dashboard.html", stats=stats)

    with app.app_context():
        init_db()
        admin_email = "admin@edem-edem.ru"
        db = get_db()
        admin = db.execute("SELECT * FROM users WHERE email = ?", (admin_email,)).fetchone()
        if admin is None:
            db.execute(
                "INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, 'admin')",
                ("Администратор", admin_email, generate_password_hash("admin123")),
            )
            db.commit()

    return app


app = create_app()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8000, debug=True)
