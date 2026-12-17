# MatchupNow

## Run locally

1. Install Node.js 20 or newer and MySQL 8.
2. Install dependencies with `npm install`.
3. Create a MySQL database (the database named in your connection settings must already exist).
4. Copy `.env.example` to `.env` and set your MySQL connection details. Use `MYSQL_SSL=true` and, when provided by your database host, `MYSQL_SSL_CA` for hosted MySQL.
5. Initialize or update the tables with `npm run db:init`.
6. Start the server with `npm start` and open `http://localhost:2005`.

The server checks the MySQL connection before accepting requests. `/health` reports whether the database is reachable. Database credentials are never stored in the source code.

Cloudinary is optional for the main application. Configure its three environment variables to enable image uploads. Set `GEMINI_API_KEY` to enable optional player-profile text extraction from uploaded images; otherwise profile details can be entered manually.

Signup and password changes store scrypt password hashes. Existing plaintext passwords remain usable: they are upgraded to a hash the next time the account logs in. The schema setup widens the users password column to support these hashes.

Run the backend tests with `npm test`. They use a mock database and do not require live database credentials.

## Deploy publicly

The app can be deployed on [Railway](https://railway.com/) with a hosted MySQL database:

1. Push this repository to GitHub.
2. Create a new Railway project and add a MySQL service.
3. Add this GitHub repository as the web service.
4. On the web service, set `DATABASE_URL` to a reference to the MySQL service's `MYSQL_URL` variable (for example, `${{MySQL.MYSQL_URL}}`; replace `MySQL` with the actual service name).
5. Set `MYSQL_SSL=true` for Railway MySQL. Its default certificate is self-signed, so for the private Railway connection also set `MYSQL_SSL_REJECT_UNAUTHORIZED=false`. This keeps TLS encryption but skips server certificate verification; use this only for a demo with non-sensitive data. For other providers, use their trusted CA with `MYSQL_SSL_CA` and keep certificate verification enabled.
6. Deploy. Railway uses `railway.json` and initializes the schema before starting the app.
7. Use the public HTTPS URL Railway assigns to the web service as your resume link.

Do not commit database passwords or API keys. Add optional Cloudinary and Gemini values only in the hosting provider's secret/environment settings.
