.PHONY: help build test lint lint-fix audit audit-ci dev-server clean install

help:
	@echo "Muraqib - Developer Environment Guardian & Performance Auditor"
	@echo ""
	@echo "Available commands:"
	@echo "  make build          Compile TypeScript to JavaScript"
	@echo "  make test           Run all tests with Vitest"
	@echo "  make lint           Run ESLint checks"
	@echo "  make lint-fix       Fix ESLint problems automatically"
	@echo "  make audit          Run full audit on http://localhost:3000 (needs a server there)"
	@echo "  make audit-ci       Collect audit data (CI mode)"
	@echo "  make dev-server     Start the sample server on http://localhost:3000"
	@echo "  make clean          Remove build artifacts and cache"
	@echo "  make install        Install dependencies"
	@echo ""

install:
	npm install

build:
	npm run build

test:
	npm test

lint:
	npm run lint

lint-fix:
	npm run lint -- --fix

audit:
	npm run audit

audit-ci:
	npm run audit:ci

dev-server:
	npm run dev-server

clean:
	rm -rf dist coverage .vitest node_modules

.DEFAULT_GOAL := help
