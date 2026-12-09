ALTER TABLE `Category`
  ADD COLUMN `code` VARCHAR(80) NULL,
  ADD UNIQUE INDEX `Category_kind_code_key` (`kind`, `code`);

ALTER TABLE `InventorySku`
  ADD COLUMN `barcode` VARCHAR(120) NULL,
  ADD COLUMN `brand` VARCHAR(180) NULL,
  ADD COLUMN `supplier` VARCHAR(180) NULL,
  ADD COLUMN `imageReference` VARCHAR(650) NULL;
