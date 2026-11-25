/** Incoming transfer stock appears on acceptance, whose time is recorded in audit.
 * Old records without that evidence retain their document date and are flagged by story queries. */
export const RECEIPT_TIME_JOIN = "LEFT JOIN (SELECT entity,MIN(created) received FROM audit WHERE action='transfer.receive' GROUP BY entity) receipt_time ON receipt_time.entity=d.id";
export const MOVEMENT_TIME = "CASE WHEN d.kind='transfer' AND m.store=d.target AND m.qty>0 THEN COALESCE(receipt_time.received,d.created) ELSE d.created END";
