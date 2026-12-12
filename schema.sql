CREATE TABLE IF NOT EXISTS tbl_users (user_id INT AUTO_INCREMENT PRIMARY KEY, Name VARCHAR(100), Address VARCHAR(200), Contact VARCHAR(50), privilege VARCHAR(20), username VARCHAR(50) UNIQUE, password VARCHAR(255), status VARCHAR(20));
CREATE TABLE IF NOT EXISTS tbl_distributor (distributor_id INT AUTO_INCREMENT PRIMARY KEY, distributor VARCHAR(100), contact VARCHAR(50), email VARCHAR(100));
CREATE TABLE IF NOT EXISTS tbl_prod_category (category_id INT AUTO_INCREMENT PRIMARY KEY, category VARCHAR(100), withExpiration VARCHAR(5) DEFAULT 'false');
CREATE TABLE IF NOT EXISTS tbl_sold_by (id INT AUTO_INCREMENT PRIMARY KEY, sold_type VARCHAR(50));
CREATE TABLE IF NOT EXISTS tbl_product (Barcode VARCHAR(50) PRIMARY KEY, product_name VARCHAR(150), description VARCHAR(255), cat_id INT, sold_type VARCHAR(50), unit_price DECIMAL(12,2), MarkUpRetailPrice DECIMAL(12,2), MarkUpWholeSalePrice DECIMAL(12,2), WholeSaleQuantity DOUBLE DEFAULT 6, critical_level DOUBLE DEFAULT 5);
CREATE TABLE IF NOT EXISTS tbl_stockin (SKU VARCHAR(80), barcode VARCHAR(50), Quantity_piece DOUBLE, Quantity_pack DOUBLE, Date_stored DATETIME, expiration_date DATE NULL, distributor_id INT NULL);
CREATE TABLE IF NOT EXISTS tbl_transaction (transaction_id INT AUTO_INCREMENT PRIMARY KEY, receipt_no VARCHAR(60), total_bill DECIMAL(12,2), total_capital DECIMAL(12,2), cash DECIMAL(12,2), `date` DATETIME, employee_id INT);
CREATE TABLE IF NOT EXISTS tbl_stockout (receipt_no VARCHAR(60), barcode VARCHAR(50), quantity DOUBLE, price_per_item DECIMAL(12,2));
CREATE TABLE IF NOT EXISTS tbl_settings (shopname VARCHAR(150), owner VARCHAR(100), address VARCHAR(255));
