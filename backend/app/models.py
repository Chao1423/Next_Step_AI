from datetime import date
from typing import Optional

from sqlmodel import Field, SQLModel


class Client(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    client_id: int = Field(index=True, unique=True)
    client_segment: str = Field(default="PROSPECT")
    client_country: str = Field(default="USA", index=True)
    client_gender: str = Field(default="M")
    age: int = Field(default=35)


class Product(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    product_id: int = Field(index=True, unique=True)
    category: str = Field(default="General")
    family_level1: str = Field(default="Unknown")
    universe: str = Field(default="Men")


class StockSnapshot(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    product_id: int = Field(index=True)
    store_country: str = Field(index=True)
    quantity: int = Field(default=0)


class Transaction(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    client_id: int = Field(index=True)
    product_id: int = Field(index=True)
    store_id: int = Field(index=True)
    sale_date: date = Field(index=True)
    quantity: int = 1
    sales_net_amount_eur: float
