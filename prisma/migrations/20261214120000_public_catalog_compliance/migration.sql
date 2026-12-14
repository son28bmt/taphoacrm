ALTER TABLE `Content`
    ADD COLUMN `originCountry` VARCHAR(120) NULL,
    ADD COLUMN `responsibleEntity` VARCHAR(250) NULL,
    ADD COLUMN `publicSaleRestricted` BOOLEAN NOT NULL DEFAULT false;
