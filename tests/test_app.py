from app import create_app


def make_app(tmp_path):
    db_path = tmp_path / "test.db"
    app = create_app({"TESTING": True, "DATABASE": str(db_path), "SECRET_KEY": "test"})
    return app


def register(client, name, email, password, role):
    return client.post(
        "/register",
        data={"name": name, "email": email, "password": password, "role": role},
        follow_redirects=True,
    )


def login(client, email, password):
    return client.post("/login", data={"email": email, "password": password}, follow_redirects=True)


def test_passenger_creates_ride(tmp_path):
    app = make_app(tmp_path)
    with app.test_client() as client:
        register(client, "Пассажир", "p@test.ru", "123456", "passenger")
        login(client, "p@test.ru", "123456")
        response = client.post(
            "/passenger",
            data={"from_address": "Тверская 1", "to_address": "Арбат 5", "distance_km": "10"},
            follow_redirects=True,
        )
        assert "Поездка создана" in response.get_data(as_text=True)
        assert "470.0 ₽" in response.get_data(as_text=True)


def test_driver_accepts_and_completes_ride(tmp_path):
    app = make_app(tmp_path)
    with app.test_client() as client:
        register(client, "Пассажир", "p2@test.ru", "123456", "passenger")
        register(client, "Водитель", "d@test.ru", "123456", "driver")

        login(client, "p2@test.ru", "123456")
        client.post(
            "/passenger",
            data={"from_address": "A", "to_address": "B", "distance_km": "5"},
            follow_redirects=True,
        )
        client.get("/logout")

        login(client, "d@test.ru", "123456")
        accepted = client.post("/ride/1/accept", follow_redirects=True)
        assert "Вы приняли заказ" in accepted.get_data(as_text=True)

        completed = client.post("/ride/1/status", data={"status": "completed"}, follow_redirects=True)
        assert "Статус обновлен" in completed.get_data(as_text=True)
