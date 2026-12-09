ALTER TABLE `Content`
    ADD COLUMN `orderUnit` ENUM('THUNG', 'LOC', 'BAO', 'HOP', 'GOI', 'CHAI', 'CAI', 'KG') NULL,
    ADD COLUMN `minOrderQty` INTEGER NULL,
    ADD COLUMN `deliveryArea` VARCHAR(500) NULL,
    ADD UNIQUE INDEX `Content_kind_code_key` (`kind`, `code`);

ALTER TABLE `Request` ADD COLUMN `interestCode` VARCHAR(80) NULL;
