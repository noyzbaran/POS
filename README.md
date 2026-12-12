# POS Web

Web port of the Java Swing POS (MySQL database `penton_pos`).

    npm install
    npm start          # http://localhost:3000

Config (env vars): DB_HOST (default: contents of db_ip.txt), DB_USER=root, DB_PASS='', DB_NAME=penton_pos, PORT=3000, SESSION_SECRET.
On first start the database/tables are created and a login `admin / admin123` is added - change it.

Notes
- Table/column names were inferred from the Java source (the repo has no SQL dump). If you reuse an existing database,
  check `schema.sql` against it. Passwords column must hold 100+ chars (`ALTER TABLE tbl_users MODIFY password VARCHAR(255);`).
- Old plain-text passwords still work; new users are stored hashed.
- Stock on hand = sum(stock-in pieces x packs) - sum(stock-out qty) (replaces the `view_rough_*` views).
