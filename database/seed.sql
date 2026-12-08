INSERT INTO products (sku, name, price_paise)
VALUES
('IPHONE-17', 'iPhone 17', 7990000),
('SAMSUNG-S25', 'Samsung Galaxy S25', 7499900),
('SONY-HEADPHONES', 'Sony Wireless Headphones', 1999900)
ON CONFLICT (sku) DO NOTHING;

INSERT INTO fulfillment_nodes (node_code, node_name, node_type, distance_km)
VALUES
('BLR-WH', 'Bangalore Warehouse', 'WAREHOUSE', 5),
('BLR-STORE', 'Bangalore Retail Store', 'STORE', 2),
('CHN-WH', 'Chennai Warehouse', 'WAREHOUSE', 350)
ON CONFLICT (node_code) DO NOTHING;

INSERT INTO inventory (product_id, node_id, total_stock, reserved_stock, sold_stock, safety_stock)
SELECT p.id, n.id, v.total_stock, 0, 0, v.safety_stock
FROM (VALUES
    ('IPHONE-17', 'BLR-WH', 50, 5),
    ('IPHONE-17', 'BLR-STORE', 10, 2),
    ('IPHONE-17', 'CHN-WH', 30, 3),
    ('SAMSUNG-S25', 'BLR-WH', 40, 5),
    ('SAMSUNG-S25', 'BLR-STORE', 8, 1),
    ('SONY-HEADPHONES', 'BLR-WH', 100, 10),
    ('SONY-HEADPHONES', 'CHN-WH', 60, 5)
) AS v(sku, node_code, total_stock, safety_stock)
JOIN products p ON p.sku = v.sku
JOIN fulfillment_nodes n ON n.node_code = v.node_code
ON CONFLICT (product_id, node_id) DO NOTHING;
