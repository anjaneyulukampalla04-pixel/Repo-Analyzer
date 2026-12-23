/**
 * Immutable health status response model.
 */
export class HealthStatusModel {
  /**
   * @param {{ ok: boolean, region: string, requestId?: string }} attrs
   */
  constructor(attrs) {
    this.ok = Boolean(attrs.ok);
    this.region = String(attrs.region);
    this.requestId = attrs.requestId || null;
  }

  /**
   * Serialize model fields.
   */
  toJSON() {
    return {
      ok: this.ok,
      region: this.region,
      requestId: this.requestId,
    };
  }
}
