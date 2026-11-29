import { ArrowRight } from "lucide-react";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { SCREEN_ICONS } from "@/components/screen-icons";
import { Button } from "@/components/ui/button";
import { isShippingUnit } from "@/lib/labels/shipping";
import { db } from "@/server/db";
import { requireScreen } from "@/server/permissions";
import { listOrders } from "@/server/shipping-labels";
import { listSchedules } from "@/server/shipping-labels/schedules";
import { ScheduleScreen, type PickableOrder } from "./schedule-screen";

/** The driver's day: choose orders that came from Priority, put them in order, print the list. */
export default async function DriverSchedulePage() {
  const access = await requireScreen("shipping");
  const t = await getTranslations("shipping.schedule");
  const shell = await getTranslations("shell.groups");
  const Icon = SCREEN_ICONS.shipping;
  const [orders, schedules] = await Promise.all([listOrders(db), listSchedules(db)]);

  const pickable: PickableOrder[] = orders.map((order) => ({
    orderId: order.id,
    orderNumber: order.orderNumber,
    customerName: order.customerName,
    address: order.address,
    city: order.city,
    phone: order.phone,
    printedCount: order.lastPrintedCount,
    printedUnit: isShippingUnit(order.lastPrintedUnit) ? order.lastPrintedUnit : null,
    notes: order.notes,
    stopNote: "",
    shipDate: order.shipDate,
    isTest: order.isTest,
  }));

  return (
    <>
      <PageHeader
        icon={<Icon />}
        eyebrow={shell("operations")}
        title={t("title")}
        description={t("description")}
        actions={
          <Button variant="outline" nativeButton={false} render={<Link href="/shipping-labels" />}>
            <ArrowRight data-icon="inline-start" className="ltr:rotate-180" />
            {t("backToOrders")}
          </Button>
        }
      />
      <ScheduleScreen
        orders={pickable}
        schedules={schedules}
        canEdit={access.can("shipping.print")}
        canDelete={access.can("shipping.delete")}
      />
    </>
  );
}
