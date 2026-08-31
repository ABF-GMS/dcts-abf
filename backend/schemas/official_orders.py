from datetime import date, datetime

from pydantic import BaseModel, Field, model_validator

from models.enums import MfrFormulationStatusEnum, ScheduleClassEnum


class OfficialOrderCreateRequest(BaseModel):
    order_no: str = Field(min_length=2, max_length=100)
    issuing_authority: str = Field(min_length=2, max_length=255)
    expires_at: date
    doc_s3_key: str = Field(min_length=1, max_length=500)
    drug_codes: list[str] = Field(min_length=1, max_length=100)

    @model_validator(mode="after")
    def validate_drugs_and_expiry(self):
        self.drug_codes = [code.strip() for code in self.drug_codes if code.strip()]
        if not self.drug_codes:
            raise ValueError("Select at least one drug.")
        if len(self.drug_codes) != len(set(self.drug_codes)):
            raise ValueError("Each drug can be selected only once.")
        return self


class OfficialOrderDrugResponse(BaseModel):
    drug_code: str
    generic_name: str | None = None
    schedule_class: ScheduleClassEnum | None = None


class OfficialOrderResponse(BaseModel):
    order_id: str
    node_id: str
    trade_name: str | None = None
    order_no: str
    issuing_authority: str
    expires_at: date
    doc_s3_key: str
    status: MfrFormulationStatusEnum
    drugs: list[OfficialOrderDrugResponse]
    reviewed_by: str | None = None
    reviewed_at: datetime | None = None
    review_notes: str | None = None
    created_at: datetime

    model_config = {"from_attributes": True}


class OfficialOrderListResponse(BaseModel):
    items: list[OfficialOrderResponse]
    total: int


class OfficialOrderReviewRequest(BaseModel):
    notes: str | None = Field(default=None, max_length=500)
