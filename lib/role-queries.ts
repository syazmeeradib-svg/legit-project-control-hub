import "server-only";
import { scoped, version } from "./queries";

export type Permission = { code: string; area: string; label: string; note: string | null; needs: string | null; fixed: boolean; notAdmin: boolean; people: string[] };
export type Role = { code: string; name: string; added: boolean; version: string; may: string[]; people: string[] };
/** Some rights come with the team department instead of the role (0008, 0013, 0016). The list of who can do what has to count those people too. */
const BY_DEPARTMENT = [["Accounts", "cost.view"], ["Accounts", "purchase.review"], ["Accounts", "finance.manage"], ["Admin & Purchasing", "cost.view"], ["Admin & Purchasing", "cost.manage"], ["Admin & Purchasing", "purchase.source"]];

export const getRoles = () => scoped(async (sql, demo) => ({
  roles: [...(await sql<Role[]>`select r.code, r.name, r.added, ${version(sql, "r")} as version, array(select permission_code from role_permissions p where p.role_code = r.code) as may,
    array(select e.full_name from employees e where e.role_code = r.code and e.is_active and e.is_demo = ${demo} order by 1) as people from roles r order by r.sort, r.name`)],
  permissions: [...(await sql<Permission[]>`select p.code, p.area, p.label, p.note, p.needs, p.fixed, p.not_admin as "notAdmin", array(select e.full_name from employees e left join departments d on d.id = e.department_id where e.is_active and e.is_demo = ${demo}
      and (exists (select from role_permissions x where x.role_code = e.role_code and x.permission_code = p.code) or e.role_code <> 'viewer' and exists (select from jsonb_array_elements(${sql.json(BY_DEPARTMENT)}::jsonb) b where b ->> 0 = d.name and b ->> 1 = p.code)) order by 1) as people
    from permissions p order by p.sort`)],
}));
