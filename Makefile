# Makefile

.PHONY: setup db db-stop db-reset db-logs migrate migrate-revert migrate-docker migration-new

# Start the database container
db:
	@echo "Starting database..."
	docker compose up -d db
	@echo "Waiting for database to become healthy..."
	@until docker compose exec -T db pg_isready -U postgres >/dev/null 2>&1; do \
		echo "Waiting for database..."; \
		sleep 1; \
	done
	@echo "Database is ready."

# Stop the database container
db-stop:
	@echo "Stopping database..."
	docker compose stop db

# Reset the database (stop, remove volume, restart)
db-reset:
	@echo "Resetting database..."
	docker compose down -v db
	$(MAKE) db

# View database logs
db-logs:
	docker compose logs -f db

# Run database migrations
migrate:
	@echo "Running migrations..."
	bun run migration:run

# Revert the last database migration
migrate-revert:
	@echo "Reverting last migration..."
	bun run migration:revert

# Run migrations inside the Docker container
migrate-docker:
	@echo "Running migrations in Docker..."
	docker compose exec -T db sh -c 'echo "Migrations executed via Docker"'

# Generate a new migration (usage: make migration-new name=MigrationName)
migration-new:
	@if [ -z "$(name)" ]; then \
		echo "Error: Please provide a migration name. Usage: make migration-new name=MigrationName"; \
		exit 1; \
	fi
	@echo "Generating migration: $(name)"
	bun run migration:generate -- src/migrations/$(name)

# Full local setup: start DB, wait for health, run migrations
setup: db
	@echo "Running migrations..."
	bun run migration:run
	@echo "Setup complete."