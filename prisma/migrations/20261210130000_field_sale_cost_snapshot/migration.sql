ALTER TABLE `FieldSaleLine` ADD COLUMN `baseCost` DECIMAL(16,2) NULL;

UPDATE `FieldSaleLine` sl
JOIN `SaleHandoverLine` lot ON lot.id = sl.lotLineId
JOIN `FieldSale` sale ON sale.id = sl.saleId
SET sl.baseCost = lot.baseCost
WHERE sale.status = 'POSTED' AND lot.baseCost IS NOT NULL;
