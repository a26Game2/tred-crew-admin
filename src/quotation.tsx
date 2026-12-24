import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, App, Button, Card, Checkbox, DatePicker, Descriptions, Empty, Form, Input, InputNumber, Modal, Pagination, Popconfirm, Radio, Select, Space, Spin, Table, Tag, Typography } from 'antd';
import { CalendarOutlined, CheckCircleOutlined, DeleteOutlined, DownloadOutlined, EditOutlined, EyeOutlined, PlusOutlined, ReloadOutlined, SaveOutlined, SendOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { getSession, query, request } from './api';
import { refreshQuotationNotifications } from './quotation-notifications';
import { downloadQuotationPdf } from './quotation-pdf';

type PackageRow = { offerPrice?: number | null; id: string; code: string; label: string; durationMinutes: number | null; price: number; isFeatured: boolean; sortOrder: number; enabled: boolean };
type Storefront = { limitedPrinting?: boolean; slug: string; categoryKey: string; publicName: string; kicker?: string; shortDescription: string; heroTitle?: string; heroAccent?: string; features: string[]; detail?: string; sortOrder: number; pricingConfig: unknown; schemaVersion: number; status: 'DRAFT' | 'PUBLISHED'; publishedAt?: string; updatedAt: string };
type ServiceConfig = { id: number; code: string; name: string; storefront: Storefront | null; packages: PackageRow[] };
type QuoteItem = { id: string; label: string; amount: number };
type QuoteDiscount = { code: string; name: string; type: 'PERCENT' | 'FIXED'; value: number; amount: number; freeShipping?: boolean; shippingDiscount?: number };
type CartPricingConfig = { transport: { hcm: number; hanoi: number }; comboEnabled: boolean; tiers: Array<{ minimumServices: number; percent: number }> };
type QuoteSnapshot = { kind?: 'CART'; lines?: Array<QuoteSnapshot & { lineId: string; durationHours?: number; serviceType?: string; displayPrice?: boolean }>;  serviceId?: number; serviceName?: string; serviceSlug?: string; total?: number | null; subtotal?: number | null; taxableAmount?: number | null; vatEnabled?: boolean; vatRate?: number; vatAmount?: number | null; discount?: QuoteDiscount; transport?: number; options?: number; currency?: string; priceStatus?: 'OFFICIAL' | 'REFERENCE' | 'CONTACT_ONLY'; priceMessage?: string; items?: QuoteItem[]; selection?: Record<string, unknown>; region?: { id?: string; name?: string } };
type ServiceImageReference = { id: string; serviceId: number; altText?: string | null };
type QuoteRequest = { id: string; code: string; status: string; customerName: string; phone: string; email?: string; eventDate?: string; eventTime?: string; venue: string; notes?: string; quoteSnapshot: QuoteSnapshot; serviceImage?: ServiceImageReference; serviceImages?: ServiceImageReference[]; eventId?: string; createdAt: string };
type DiscountCodeRow = { id: string; code: string; name: string; type: 'PERCENT' | 'FIXED'; scope: 'TOTAL' | 'PRINTING'; value: number; maxDiscount: number | null; freeShipping: boolean; minimumSubtotal: number; startsAt: string | null; endsAt: string | null; usageLimit: number | null; usageCount: number; enabled: boolean; createdAt: string; updatedAt: string };
type VatSettings = { cartConfig?: CartPricingConfig; id: number; vatEnabled: boolean; vatRate: number; updatedAt?: string };
type OfficialRegionId = 'danang' | 'hcm' | 'hanoi';
type OtherRegionMode = 'REFERENCE' | 'CONTACT_ONLY';
type RegionPolicy = { defaultRegionId: OfficialRegionId; otherMode: OtherRegionMode; referenceRegionId: OfficialRegionId; otherMessage: string };
type OptionalAddOn = { label: string; price: number };

function QuotationServiceImage({ image, serviceName }: { image: ServiceImageReference; serviceName: string }) {
  const [source, setSource] = useState<string>();
  useEffect(() => { let active = true; let objectUrl = ''; void request<Blob>(`/service-items/${image.serviceId}/images/${image.id}`, { raw: true }).then(response => { if (active) { objectUrl = URL.createObjectURL(response.data); setSource(objectUrl); } }).catch(() => { if (active) setSource(''); }); return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); }; }, [image.id, image.serviceId]);
  return <div className="quotation-service-image">{source ? <img src={source} alt={image.altText || serviceName} /> : <span>{serviceName}</span>}</div>;
}
type StaffingConfig = { supervisorPricePerHour: number; supportPricePerHour: number; femaleOnlyPrice: number };
type PhotoboothPackageConfig = { hours: number; photos: number; note?: string; enabled: boolean };
type PricingConfig = Record<string, unknown> & { type?: string; regionPolicy?: RegionPolicy; optionalAddOn?: OptionalAddOn; staffing?: StaffingConfig; supervisionPricePerHour?: number; photoPricePerImage?: number; packages?: PhotoboothPackageConfig[] };

const vnd = (value?: number | null) => new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(value || 0);
const normalizeDiscountCode = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toUpperCase().replace(/[^A-Z0-9_-]/g, '');
const statusColors: Record<string, string> = { NEW: 'blue', CONTACTED: 'gold', CONFIRMED: 'green', REJECTED: 'red', DRAFT: 'default', PUBLISHED: 'green' };
const quotationStatusOptions = [
  { value: 'NEW', label: 'Yêu cầu mới' },
  { value: 'CONTACTED', label: 'Đã liên hệ' },
  { value: 'CONFIRMED', label: 'Xác nhận & khóa lịch' },
  { value: 'REJECTED', label: 'Đã từ chối' },
];
const quotationStatusLabels = Object.fromEntries(quotationStatusOptions.map((item) => [item.value, item.label]));
const officialRegions: Array<{ id: OfficialRegionId; label: string }> = [{ id: 'danang', label: 'Đà Nẵng' }, { id: 'hcm', label: 'TP. Hồ Chí Minh' }, { id: 'hanoi', label: 'Hà Nội' }];
const referenceMessage = 'Giá trên mang tính tham khảo. Chi phí vận chuyển, công tác và tổng báo giá sẽ được xác nhận theo địa điểm tổ chức.';
const contactMessage = 'Khu vực này chưa có cấu hình giá. Vui lòng gửi thông tin sự kiện để T-RED xác nhận báo giá.';
const defaultRegionPolicy = (categoryKey: string): RegionPolicy => categoryKey === 'glambot'
  ? { defaultRegionId: 'danang', otherMode: 'CONTACT_ONLY', referenceRegionId: 'hcm', otherMessage: contactMessage }
  : { defaultRegionId: 'danang', otherMode: 'REFERENCE', referenceRegionId: 'danang', otherMessage: referenceMessage };
const defaultPricing: Record<string, unknown> = {
  photobooth: { type: 'photobooth', baseDurationHours: 1, basePrice: 1500000, additionalHourPrice: 0, photoPricePerImage: 10000, packages: [{ hours: 1, photos: 150, enabled: true }, { hours: 2, photos: 250, enabled: true }, { hours: 4, photos: 400, enabled: true }], staffing: { supervisorPricePerHour: 150000, supportPricePerHour: 250000, femaleOnlyPrice: 300000 }, transport: { basePrice: 400000, includedDistanceKm: 15, additionalPricePerKm: 20000, regionalBasePrices: { hcm: 7000000, hanoi: 7000000 } }, printing: { fixedPricePerPrint: 0, minimumPrints: 200, unlimitedPricePerHour: 0 }, guide: { pricePerPersonPerHour: 0, minimumHours: 2 }, aiPackages: [] },
  experience: { type: 'experience', staffing: { supervisorPricePerHour: 0, supportPricePerHour: 250000, femaleOnlyPrice: 300000 }, transport: { basePrice: 0, includedDistanceKm: 0, additionalPricePerKm: 0 } },
  booth360: { type: 'booth360', staffing: { supervisorPricePerHour: 0, supportPricePerHour: 250000, femaleOnlyPrice: 300000 }, minimumPackageHoursByRegion: { hcm: 4, hanoi: 4 }, transport: { basePrice: 400000, includedDistanceKm: 15, additionalPricePerKm: 20000, regionalBasePrices: { hcm: 7000000, hanoi: 7000000 } } },
  glambot: { type: 'glambot', staffing: { supervisorPricePerHour: 0, supportPricePerHour: 250000, femaleOnlyPrice: 300000 }, otherRegion: { baseDurationHours: 4, basePrice: 36000000, additionalHourPrice: 3000000, maximumHours: 12 } },
};
const staffingFrom = (pricing: PricingConfig): StaffingConfig => ({ supervisorPricePerHour: ['experience', 'booth360', 'glambot'].includes(pricing.type ?? '') ? 0 : (pricing.staffing?.supervisorPricePerHour ?? pricing.supervisionPricePerHour ?? 0), supportPricePerHour: pricing.staffing?.supportPricePerHour ?? 0, femaleOnlyPrice: pricing.staffing?.femaleOnlyPrice ?? 300000 });
const pricingJsonForEditor = (pricing: PricingConfig) => { const { regionPolicy: _regionPolicy, optionalAddOn: _optionalAddOn, staffing: _staffing, supervisionPricePerHour: _legacySupervision, ...advanced } = pricing; if (pricing.type === 'glambot') delete advanced.transport; return JSON.stringify(advanced, null, 2); };

function useServiceConfig(serviceId: number) {
  const [data, setData] = useState<ServiceConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setData((await request<ServiceConfig>(`/quotation/service-items/${serviceId}/storefront`)).data); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Không tải được cấu hình dịch vụ'); }
    finally { setLoading(false); }
  }, [serviceId]);
  useEffect(() => { void load(); }, [load]);
  return { data, loading, error, load };
}

export function ServicePublicationPanel({ serviceId, onConfigure, onChanged }: { serviceId: number; onConfigure: () => void; onChanged?: () => void }) {
  const { message } = App.useApp();
  const config = useServiceConfig(serviceId);
  const isAdmin = getSession()?.user.role === 'ADMIN';
  const storefront = config.data?.storefront;
  const publish = async (value: boolean) => {
    try { await request(`/quotation/service-items/${serviceId}/storefront/${value ? 'publish' : 'unpublish'}`, { method: 'POST' }); message.success(value ? 'Đã xuất bản dịch vụ' : 'Đã chuyển dịch vụ về bản nháp'); await config.load(); onChanged?.(); }
    catch (reason) { message.error(reason instanceof Error ? reason.message : 'Không thể đổi trạng thái xuất bản'); }
  };
  if (config.loading) return <Card className="publication-card"><Spin size="small"/> Đang tải trạng thái xuất bản...</Card>;
  return <Card className="publication-card" title={<Space>Trạng thái nội dung <Tag color={storefront ? statusColors[storefront.status] : 'default'}>{storefront?.status || 'CHƯA CẤU HÌNH'}</Tag></Space>} extra={isAdmin && storefront ? <Space><Button disabled={storefront.status === 'DRAFT'} onClick={() => void publish(false)}>Về bản nháp</Button><Button type="primary" icon={<SendOutlined/>} disabled={storefront.status === 'PUBLISHED'} onClick={() => void publish(true)}>PUBLISHED</Button></Space> : null}>
    {config.error && <Alert type="error" showIcon message={config.error}/>} {storefront ? <div className="publication-summary"><div><span>Tên public</span><strong>{storefront.publicName}</strong></div><div><span>Đường dẫn</span><strong>/{storefront.slug}</strong></div><div><span>Cập nhật</span><strong>{new Date(storefront.updatedAt).toLocaleString('vi-VN')}</strong></div></div> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Dịch vụ chưa có nội dung và gói giá"/>}
    <Button style={{ marginTop: 16 }} onClick={onConfigure}>{storefront ? 'Mở nội dung & gói giá' : 'Bắt đầu cấu hình'}</Button>
  </Card>;
}

export function ShowPriceSettings({serviceId}: {serviceId:number}) {
  const {data,loading,error,load} = useServiceConfig(serviceId);
  const {message} = App.useApp();
  const [saving,setSaving] = useState(false);
  const admin = getSession()?.user.role === 'ADMIN';
  useEffect(()=>{setLimited(!!data?.storefront?.limitedPrinting);setDraft({});},[data]);
  const [limited,setLimited] = useState(false);
  const [draft,setDraft] = useState<Record<string,{price?:number|null;offer?:number|null}>>({});
  if (loading) return <Spin/>;
  if (error) return <Alert type="error" message={error}/>;
  if (data?.storefront?.categoryKey !== 'photobooth') return <Empty description="Chỉ áp dụng cho Photobooth"/>;
  const packs = data.packages.filter(p=>p.code.startsWith('show-'));
  const current = (p:PackageRow) => ({price:p.price,offer:p.offerPrice??null,...draft[p.id]});
  const save = async () => {
    const prices = packs.filter(p=>draft[p.id]).map(p=>({id:p.id,price:current(p).price,offerPrice:current(p).offer}));
    if (prices.some(p=>!p.price || p.price<1 || (p.offerPrice!=null && (p.offerPrice<1 || p.offerPrice<=p.price)))) {
      message.error('Nhập giá gốc dương. Giá cũ phải cao hơn giá gốc hoặc để trống.');
      return;
    }
    setSaving(true);
    try {
      await request('/quotation/service-items/'+serviceId+'/show-prices',{method:'PUT',body:{limited,prices}});
      message.success('Đã lưu chế độ in và giá bán');
      await load();
    } catch(e) {message.error(e instanceof Error?e.message:'Không thể lưu giá');}
    finally {setSaving(false);}
  };
  const field = (key:'price'|'offer') => (_:unknown,p:PackageRow) =>
    <InputNumber<number> min={key==='price'?1:0} precision={0} step={50000} placeholder="Chưa đặt"
      style={{width:'100%'}} disabled={saving||!admin} value={current(p)[key]}
      onChange={value=>setDraft(old=>({...old,[p.id]:{...old[p.id],[key]:value}}))}/>;
  return <section className="service-tab-section package-section">
    <Space direction="vertical" size="middle" style={{width:'100%'}}>
      <Typography.Text type="secondary">Báo giá và giỏ hàng luôn tính theo giá gốc. Giá offer là giá cũ được gạch ngang. Để trống nếu không giảm giá.</Typography.Text>
      <Radio.Group disabled={saving||!admin} optionType="button" buttonStyle="solid" value={limited} onChange={e=>setLimited(e.target.value)}>
        <Radio.Button value={true}>In giới hạn</Radio.Button><Radio.Button value={false}>In không giới hạn</Radio.Button>
      </Radio.Group>
      {limited ? <Alert message="Giữ bảng giá cũ trong tab Gói giá."/> : <>
      <b>25 giây/ảnh · Đã bao gồm nhân sự vận hành</b>
      <Table rowKey="id" dataSource={packs} pagination={false} columns={[
        {title:'Thời lượng',dataIndex:'label'},
        {title:'Giá gốc (₫)',render:field('price')},
        {title:'Giá cũ / offer (₫)',render:field('offer')},
        {title:'Khách thấy',render:(_,p:PackageRow)=>{
          const {price,offer}=current(p);
          if (!price) return <Typography.Text type="danger">Nhập giá gốc</Typography.Text>;
          if (!offer) return price.toLocaleString('vi-VN')+' ₫';
          if (offer<=price) return <Typography.Text type="danger">Cần cao hơn giá gốc</Typography.Text>;
          return <><s>{offer.toLocaleString('vi-VN')} ₫</s> <Tag color="red">−{Math.round(100*(1-price/offer))}%</Tag><br/><b>{price.toLocaleString('vi-VN')} ₫</b></>;
        }}
      ]}/></>}
      {admin && <div style={{display:'flex',justifyContent:'flex-end'}}><Button type="primary" icon={<SaveOutlined/>} loading={saving} onClick={save}>Lưu thay đổi</Button></div>}
    </Space>
  </section>;
}

export function ServicePricingContent({ section, serviceId, serviceName, onChanged }: { section: "content" | "pricing"; serviceId: number; serviceName: string; onChanged?: () => void }) {
  const contentOnly = section === "content";
  const { message } = App.useApp();
  const config = useServiceConfig(serviceId);
  const [form] = Form.useForm();
  const [packageForm] = Form.useForm();
  const hasNoSupervisionCharge = ['experience', 'booth360', 'glambot'].includes(Form.useWatch('categoryKey', form));
  const [saving, setSaving] = useState(false);
  const [packageOpen, setPackageOpen] = useState(false);
  const [editingPackage, setEditingPackage] = useState<PackageRow | null>(null);
  const isAdmin = getSession()?.user.role === 'ADMIN';
  useEffect(() => {
    if (config.loading) return;
    const current = config.data?.storefront;
    if (current) {
      const pricingConfig = current.pricingConfig as PricingConfig;
      const staffing = staffingFrom(pricingConfig);
      form.setFieldsValue({ ...current, ...(pricingConfig.regionPolicy || defaultRegionPolicy(current.categoryKey)), ...staffing, optionalAddOnEnabled: !!pricingConfig.optionalAddOn, optionalAddOnLabel: pricingConfig.optionalAddOn?.label || 'Dựng video lời chúc phát trong tiệc', optionalAddOnPrice: pricingConfig.optionalAddOn?.price ?? 800000, photoPricePerImage: pricingConfig.photoPricePerImage ?? 10000, photoPackages: (pricingConfig.packages || [{ hours: 1, photos: 150, enabled: true }, { hours: 2, photos: 250, enabled: true }, { hours: 4, photos: 400, enabled: true }]).map((pack: PhotoboothPackageConfig) => ({ ...pack, note: pack.note ?? 'Nhân viên · Khung ảnh · QR tải ảnh · Vận chuyển' })), featuresText: current.features.join('\n'), pricingJson: pricingJsonForEditor(pricingConfig) });
    } else {
      const categoryKey = 'photobooth';
      const pricingConfig = defaultPricing[categoryKey] as PricingConfig;
      form.setFieldsValue({ categoryKey, slug: serviceName.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''), publicName: serviceName, shortDescription: serviceName, featuresText: '', sortOrder: 0, schemaVersion: 3, pricingJson: pricingJsonForEditor(pricingConfig), ...staffingFrom(pricingConfig), ...defaultRegionPolicy(categoryKey) });
    }
  }, [config.data, config.loading, form, serviceName]);
  const save = async (values: Record<string, unknown>) => {
    setSaving(true);
    try {
      // The PUT endpoint replaces both sections. Merge only the active form into the latest record.
      const current = (await request<ServiceConfig>(`/quotation/service-items/${serviceId}/storefront`)).data.storefront;
      if (contentOnly) {
        const category = String(values.categoryKey);
        const sameCategory = current?.categoryKey === category;
        if (current && current.categoryKey !== config.data?.storefront?.categoryKey) throw new Error('Nhóm đã thay đổi. Vui lòng mở lại chi tiết.');
        if (current && !sameCategory) {
          const confirmed = await new Promise<boolean>(resolve => Modal.confirm({
            title: 'Đổi nhóm hiển thị?', content: 'Cấu hình giá sẽ chuyển về mặc định của nhóm mới.',
            okText: 'Đổi nhóm', cancelText: 'Hủy', onOk: () => resolve(true), onCancel: () => resolve(false),
          }));
          if (!confirmed) return;
        }
        const pricingConfig = sameCategory ? current?.pricingConfig : defaultPricing[category];
        const features = String(values.featuresText || '').split('\n').map(v=>v.trim()).filter(Boolean);
        await request(`/quotation/service-items/${serviceId}/storefront`, { method: 'PUT', body: { ...values, features, pricingConfig } });
        message.success('Đã lưu nội dung hiển thị');
        await config.load();
        onChanged?.();
        return;
      }
      if (!current || current.categoryKey !== values.categoryKey) throw new Error('Nhóm dịch vụ đã thay đổi. Vui lòng mở lại chi tiết.');
      const pricingConfig = JSON.parse(String(values.pricingJson)) as PricingConfig;
      pricingConfig.staffing = { supervisorPricePerHour: ['experience', 'booth360', 'glambot'].includes(pricingConfig.type ?? '') ? 0 : Number(values.supervisorPricePerHour), supportPricePerHour: Number(values.supportPricePerHour), femaleOnlyPrice: Number(values.femaleOnlyPrice) };
      if (pricingConfig.type === 'photobooth') { pricingConfig.photoPricePerImage = Number(values.photoPricePerImage || 10000); pricingConfig.packages = (values.photoPackages as PhotoboothPackageConfig[]).map((item) => ({ hours: Number(item.hours), photos: Number(item.photos), note: item.note?.trim(), enabled: Boolean(item.enabled) })); }
      delete pricingConfig.supervisionPricePerHour;
      pricingConfig.regionPolicy = { defaultRegionId: values.defaultRegionId as OfficialRegionId, otherMode: values.otherMode as OtherRegionMode, referenceRegionId: values.referenceRegionId as OfficialRegionId, otherMessage: String(values.otherMessage) };
      if (values.categoryKey === 'experience' && values.optionalAddOnEnabled) pricingConfig.optionalAddOn = { label: String(values.optionalAddOnLabel), price: Number(values.optionalAddOnPrice) };
      else delete pricingConfig.optionalAddOn;
      await request(`/quotation/service-items/${serviceId}/storefront`, { method: 'PUT', body: { ...current, pricingConfig } });
      message.success('Đã lưu cấu hình giá'); await config.load(); onChanged?.();
    } catch (reason) { message.error(reason instanceof SyntaxError ? 'Cấu hình giá nâng cao không phải JSON hợp lệ' : reason instanceof Error ? reason.message : 'Không thể lưu cấu hình'); }
    finally { setSaving(false); }
  };
  const openPackage = (item?: PackageRow) => { setEditingPackage(item || null); packageForm.setFieldsValue(item || { durationMinutes: 120, price: 0, sortOrder: config.data?.packages.length || 0, enabled: true, isFeatured: false }); setPackageOpen(true); };
  const savePackage = async (values: Record<string, unknown>) => { try { await request(`/quotation/service-items/${serviceId}/packages${editingPackage ? `/${editingPackage.id}` : ''}`, { method: editingPackage ? 'PATCH' : 'POST', body: values }); message.success('Đã lưu gói giá'); setPackageOpen(false); await config.load(); onChanged?.(); } catch (reason) { message.error(reason instanceof Error ? reason.message : 'Không thể lưu gói giá'); } };
  if (config.loading) return <div className="modal-loading"><Spin/></div>;
  if (!contentOnly && !config.data?.storefront) return <Alert type="info" message={config.error || 'Hãy lưu Nội dung hiển thị trước khi thiết lập gói giá.'}/>;
  return <div className="pricing-content-layout">
  {!contentOnly && <section className="service-tab-section package-section"><div className="service-detail-heading"><div><h3>Gói giá</h3><p>Các lựa chọn thời lượng và giá bán của dịch vụ.</p></div>{isAdmin && <Button type="primary" icon={<PlusOutlined/>} onClick={() => openPackage()}>Thêm gói</Button>}</div><Table rowKey="id" dataSource={config.data?.packages || []} pagination={false} locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chưa có gói giá"/> }} columns={[{ title: 'Code', dataIndex: 'code' }, { title: 'Tên gói', dataIndex: 'label' }, { title: 'Thời lượng', dataIndex: 'durationMinutes', render: value => value ? `${value} phút` : '—' }, { title: 'Giá', dataIndex: 'price', render: (value, row) => row.isFeatured ? <Space direction="vertical" size={2}><Typography.Text strong style={{color:'#bd1e2f',fontSize:17}}>{vnd(value)}</Typography.Text><Tag color="red">Nổi bật</Tag></Space> : vnd(value) }, { title: 'Trạng thái', render: (_, row) => <Space><Tag color={row.enabled ? 'green' : 'default'}>{row.enabled ? 'Đang bán' : 'Tạm ẩn'}</Tag></Space> }, { title: '', render: (_, row) => isAdmin && <Space><Button type="text" icon={<EditOutlined/>} onClick={() => openPackage(row)}/><Popconfirm title="Xóa gói này?" onConfirm={async () => { await request(`/quotation/service-items/${serviceId}/packages/${row.id}`, { method: 'DELETE' }); await config.load(); onChanged?.(); }}><Button type="text" danger icon={<DeleteOutlined/>}/></Popconfirm></Space> }]}/></section>}
  {config.error && <Alert type="error" showIcon message={config.error}/>}<Form form={form} layout="vertical" disabled={!isAdmin} onFinish={save}>
    {contentOnly ? <><section className="service-tab-section"><div className="service-detail-heading"><div><h3>Nội dung hiển thị</h3><p>Thông tin khách hàng nhìn thấy khi chọn dịch vụ.</p></div></div><div className="form-pair"><Form.Item name="categoryKey" label="Nhóm hiển thị" rules={[{ required: true }]}><Select options={[{ value: 'photobooth', label: 'Photobooth' }, { value: 'experience', label: 'Experience Booth' }, { value: 'booth360', label: 'Booth 360' }, { value: 'glambot', label: 'Glambot' }]}/></Form.Item><Form.Item name="slug" label="Slug" rules={[{ required: true }, { pattern: /^[a-z0-9]+(?:-[a-z0-9]+)*$/, message: 'Chỉ dùng chữ thường, số và dấu gạch ngang' }]}><Input/></Form.Item></div><div className="form-pair"><Form.Item name="publicName" label="Tên public" rules={[{ required: true }]}><Input/></Form.Item><Form.Item name="kicker" label="Kicker"><Input/></Form.Item></div><Form.Item name="shortDescription" label="Mô tả ngắn" rules={[{ required: true }]}><Input.TextArea rows={2}/></Form.Item><div className="form-pair"><Form.Item name="heroTitle" label="Hero title"><Input/></Form.Item><Form.Item name="heroAccent" label="Hero accent"><Input/></Form.Item></div><Form.Item name="featuresText" label="Điểm nổi bật (mỗi dòng một mục)"><Input.TextArea rows={4}/></Form.Item><Form.Item name="detail" label="Chi tiết"><Input.TextArea rows={3}/></Form.Item><div className="form-pair"><Form.Item name="sortOrder" label="Thứ tự"><InputNumber min={0} style={{ width: '100%' }}/></Form.Item><Form.Item name="schemaVersion" label="Schema version"><InputNumber min={1} style={{ width: '100%' }}/></Form.Item></div></section>
      {isAdmin && <Button type="primary" htmlType="submit" icon={<SaveOutlined/>} loading={saving}>Lưu nội dung</Button>}
    </> : <>
    <Form.Item hidden name="categoryKey"><Input/></Form.Item>
    <Card className="region-policy-card" title="Khu vực áp dụng giá" size="small"><Typography.Paragraph type="secondary">Ba khu vực có giá chính thức. Khu vực khác có thể dùng giá tham khảo hoặc yêu cầu liên hệ.</Typography.Paragraph><div className="official-region-grid">{officialRegions.map(region => <div className="official-region" key={region.id}><span>{region.label}</span><Tag color="green">Giá chính thức</Tag></div>)}</div><div className="form-pair region-policy-fields"><Form.Item name="defaultRegionId" label="Khu vực mặc định" rules={[{ required: true }]}><Select options={officialRegions.map(region => ({ value: region.id, label: region.label }))}/></Form.Item><Form.Item name="otherMode" label="Khu vực khác" rules={[{ required: true }]}><Radio.Group optionType="button" buttonStyle="solid" options={[{ value: 'REFERENCE', label: 'Giá tham khảo' }, { value: 'CONTACT_ONLY', label: 'Chỉ liên hệ' }]}/></Form.Item></div><Form.Item noStyle shouldUpdate={(before, after) => before.otherMode !== after.otherMode}>{({ getFieldValue }) => getFieldValue('otherMode') === 'REFERENCE' ? <Form.Item name="referenceRegionId" label="Lấy giá tham khảo từ" rules={[{ required: true }]}><Select options={officialRegions.map(region => ({ value: region.id, label: region.label }))}/></Form.Item> : null}</Form.Item><Form.Item name="otherMessage" label="Thông báo cho khu vực khác" rules={[{ required: true }, { max: 500 }]}><Input.TextArea rows={3} showCount maxLength={500}/></Form.Item></Card>
    <Form.Item noStyle shouldUpdate={(before, after) => before.categoryKey !== after.categoryKey || before.optionalAddOnEnabled !== after.optionalAddOnEnabled}>{({ getFieldValue }) => getFieldValue('categoryKey') === 'experience' ? <Card className="region-policy-card" title="Dịch vụ thêm" size="small"><Typography.Paragraph type="secondary">Bật để khách có lựa chọn Có/Không. Mặc định phía khách luôn là Không.</Typography.Paragraph><Form.Item name="optionalAddOnEnabled" valuePropName="checked"><Checkbox>Hiển thị lựa chọn dịch vụ thêm</Checkbox></Form.Item>{getFieldValue('optionalAddOnEnabled') ? <div className="form-pair"><Form.Item name="optionalAddOnLabel" label="Tên dịch vụ thêm" rules={[{ required: true }, { max: 200 }]}><Input/></Form.Item><Form.Item name="optionalAddOnPrice" label="Giá cộng thêm" rules={[{ required: true }]}><InputNumber min={0} step={100000} addonAfter="đ" style={{ width: '100%' }}/></Form.Item></div> : null}</Card> : null}</Form.Item>
    <Form.Item noStyle shouldUpdate={(before, after) => before.categoryKey !== after.categoryKey}>{({ getFieldValue }) => getFieldValue('categoryKey') === 'photobooth' ? <Card className="region-policy-card" title="In giới hạn · Bảng giá cũ" size="small"><Typography.Paragraph type="secondary">Giá gói gồm thuê máy + nhân sự vận hành + số ảnh × đơn giá in. Có thể bật/tắt từng mốc 1 giờ, 2 giờ, 4 giờ.</Typography.Paragraph><Form.Item name="photoPricePerImage" label="Đơn giá mỗi ảnh" rules={[{ required: true }]}><InputNumber min={0} step={1000} addonAfter="đ/ảnh" style={{ width: 240 }}/></Form.Item><Form.List name="photoPackages">{(fields, { add, remove }) => <div className="photo-package-list">{fields.map((field) => <div className="photo-package-row" key={field.key}><Form.Item name={[field.name, 'hours']} label="Thời lượng" rules={[{ required: true }]}><InputNumber min={1} max={24} addonAfter="giờ" /></Form.Item><Form.Item name={[field.name, 'photos']} label="Số ảnh" rules={[{ required: true }]}><InputNumber min={1} step={50} addonAfter="ảnh" /></Form.Item><Form.Item name={[field.name, 'enabled']} valuePropName="checked"><Checkbox>Bật</Checkbox></Form.Item><Button danger onClick={() => remove(field.name)}>Xóa</Button><Form.Item style={{ gridColumn: '1 / -1' }} name={[field.name, 'note']} label="Ghi chú trên bảng giá"><Input.TextArea maxLength={300} showCount autoSize={{ minRows: 1, maxRows: 4 }} /></Form.Item></div>)}<Button onClick={() => add({ note: 'Nhân viên · Khung ảnh · QR tải ảnh · Vận chuyển', hours: 1, photos: 150, enabled: true })}>Thêm mốc giá</Button></div>}</Form.List></Card> : null}</Form.Item>
    <Card className="region-policy-card" title="Chi phí nhân sự" size="small"><Typography.Paragraph type="secondary">Experience, Booth 360 và Glambot không tính phí giám sát / vận hành riêng. Photobooth tính 1 người. Hướng dẫn được nhân theo số lượng khách chọn. Full nữ là phụ thu cố định cho mỗi báo giá.</Typography.Paragraph><div className="form-pair"><Form.Item name="supervisorPricePerHour" label={hasNoSupervisionCharge ? "Giám sát / vận hành (không áp dụng)" : "Giám sát / vận hành"} rules={[{ required: true, message: 'Nhập giá giám sát / vận hành' }]}><InputNumber disabled={hasNoSupervisionCharge} min={0} precision={0} step={50000} addonAfter="đ/giờ" style={{ width: '100%' }}/></Form.Item><Form.Item name="supportPricePerHour" label="Hướng dẫn" rules={[{ required: true, message: 'Nhập giá hướng dẫn' }]}><InputNumber min={0} precision={0} step={50000} addonAfter="đ/giờ" style={{ width: '100%' }}/></Form.Item></div><Form.Item name="femaleOnlyPrice" label="Phụ thu Full nữ" rules={[{ required: true, message: 'Nhập phụ thu Full nữ' }]}><InputNumber min={0} precision={0} step={50000} addonAfter="đ/lần" style={{ width: '100%' }}/></Form.Item></Card>
    <Form.Item name="pricingJson" label="Cấu hình giá nâng cao (JSON)" extra="Chính sách khu vực và dịch vụ thêm được ghép tự động khi lưu." rules={[{ required: true }]}><Input.TextArea rows={14} style={{ fontFamily: 'monospace' }}/></Form.Item>{isAdmin && <Button type="primary" htmlType="submit" icon={<SaveOutlined/>} loading={saving}>Lưu cấu hình giá</Button>}
    </>}
  </Form>

  {!contentOnly && <Modal title={editingPackage ? 'Sửa gói giá' : 'Thêm gói giá'} open={packageOpen} onCancel={() => setPackageOpen(false)} onOk={() => packageForm.submit()} destroyOnHidden><Form form={packageForm} layout="vertical" onFinish={savePackage}><div className="form-pair"><Form.Item name="code" label="Code" rules={[{ required: true }, { pattern: /^[a-z0-9]+(?:-[a-z0-9]+)*$/ }]}><Input disabled={!!editingPackage}/></Form.Item><Form.Item name="label" label="Tên gói" rules={[{ required: true }]}><Input/></Form.Item></div><div className="form-pair"><Form.Item name="durationMinutes" label="Thời lượng (phút)"><InputNumber min={1} style={{ width: '100%' }}/></Form.Item><Form.Item name="price" label="Giá bán" rules={[{ required: true }]}><InputNumber min={0} step={100000} style={{ width: '100%' }}/></Form.Item></div><div className="form-pair"><Form.Item name="sortOrder" label="Thứ tự"><InputNumber min={0} style={{ width: '100%' }}/></Form.Item><Space><Form.Item name="isFeatured" valuePropName="checked"><Checkbox>Nổi bật</Checkbox></Form.Item><Form.Item name="enabled" valuePropName="checked"><Checkbox>Đang bán</Checkbox></Form.Item></Space></div></Form></Modal>}
  </div>;
}

export function QuotationVatSettingsPanel() {
  const { message } = App.useApp();
  const [form] = Form.useForm<VatSettings>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string>();
  const isAdmin = getSession()?.user.role === 'ADMIN';
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const settings = (await request<VatSettings>('/quotation/settings')).data;
      form.setFieldsValue(settings);
      setUpdatedAt(settings.updatedAt);
    } catch (reason) { message.error(reason instanceof Error ? reason.message : 'Không tải được cấu hình VAT'); }
    finally { setLoading(false); }
  }, [form, message]);
  useEffect(() => { void load(); }, [load]);
  const save = async (values: VatSettings) => {
    setSaving(true);
    try {
      const settings = (await request<VatSettings>('/quotation/settings', { method: 'PATCH', body: { vatEnabled: values.vatEnabled, vatRate: values.vatRate, cartConfig: values.cartConfig } })).data;
      form.setFieldsValue(settings);
      setUpdatedAt(settings.updatedAt);
      message.success('Đã cập nhật cấu hình cho báo giá mới');
    } catch (reason) { message.error(reason instanceof Error ? reason.message : 'Không thể cập nhật VAT'); }
    finally { setSaving(false); }
  };
  const clearPublicCache = async () => {
    setClearingCache(true);
    try {
      await request('/quotation/cache/public-catalog/clear', { method: 'POST' });
      message.success('Đã xóa cache báo giá public');
    } catch (reason) { message.error(reason instanceof Error ? reason.message : 'Không thể xóa cache báo giá'); }
    finally { setClearingCache(false); }
  };
  if (loading) return <Card className="vat-settings-card"><Spin/> Đang tải cấu hình VAT...</Card>;
  return <Card className="vat-settings-card" title="VAT, giỏ hàng và ưu đãi combo" extra={<Space wrap>{updatedAt ? <Typography.Text type="secondary">Cập nhật {dayjs(updatedAt).format('DD/MM/YYYY HH:mm')}</Typography.Text> : null}{isAdmin && <Popconfirm title="Xóa cache báo giá public?" description="Lần truy cập tiếp theo sẽ đọc lại giá và nội dung mới từ database." okText="Xóa cache" cancelText="Hủy" onConfirm={() => void clearPublicCache()}><Button icon={<ReloadOutlined/>} loading={clearingCache}>Xóa cache báo giá</Button></Popconfirm>}</Space>}>
    <Alert type="info" showIcon message="VAT được tính sau ưu đãi" description="Mỗi yêu cầu sẽ lưu tỷ lệ và số tiền VAT tại thời điểm gửi. Thay đổi tại đây chỉ áp dụng cho báo giá mới."/>
    <Form form={form} layout="vertical" disabled={!isAdmin} onFinish={save} className="vat-settings-form">
      <Form.Item name="vatEnabled" valuePropName="checked"><Checkbox>Tính VAT khi tạo báo giá</Checkbox></Form.Item>
      <Form.Item noStyle shouldUpdate={(before, after) => before.vatEnabled !== after.vatEnabled || before.vatRate !== after.vatRate}>{({ getFieldValue }) => <>
        <Form.Item name="vatRate" label="Thuế suất VAT" rules={[{ required: true, message: 'Nhập thuế suất VAT' }]}><InputNumber min={0} max={100} precision={0} addonAfter="%" style={{ width: 220 }}/></Form.Item>
        <div className="vat-preview"><span>Ví dụ với tạm tính 1.000.000 ₫</span><strong>{getFieldValue('vatEnabled') ? `${vnd(1_000_000 * (1 + Number(getFieldValue('vatRate') || 0) / 100))} · VAT ${vnd(1_000_000 * Number(getFieldValue('vatRate') || 0) / 100)}` : `${vnd(1_000_000)} · Không tính VAT`}</strong></div>
      </>}</Form.Item>
      <Card size="small" title="Vận chuyển giỏ hàng" style={{ marginBottom: 16 }}>
        <Typography.Paragraph type="secondary">Một mức phí cho cả giỏ tại HCM/Hà Nội, không cộng phụ phí theo km. Giỏ chỉ Glambot miễn vận chuyển.</Typography.Paragraph>
        <div className="form-pair"><Form.Item name={['cartConfig', 'transport', 'hcm']} label="TP. Hồ Chí Minh" rules={[{ required: true }]}><InputNumber min={0} max={100000000} precision={0} addonAfter="đ/giỏ" /></Form.Item><Form.Item name={['cartConfig', 'transport', 'hanoi']} label="Hà Nội" rules={[{ required: true }]}><InputNumber min={0} max={100000000} precision={0} addonAfter="đ/giỏ" /></Form.Item></div>
      </Card>
      <Card size="small" title="Giảm giá combo" style={{ marginBottom: 16 }}>
        <Form.Item name={['cartConfig', 'comboEnabled']} valuePropName="checked"><Checkbox>Bật giảm giá theo số dịch vụ khác nhau</Checkbox></Form.Item>
        <Typography.Paragraph type="secondary">Giảm trên tiền gói dịch vụ. Không giảm tùy chọn, vận chuyển hoặc VAT; không cộng dồn voucher. Áp dụng bậc cao nhất đủ điều kiện.</Typography.Paragraph>
        <Form.List name={['cartConfig', 'tiers']}>{(fields, { add, remove }) => <div className="combo-tier-list">{fields.map(field => <div className="combo-tier-row" key={field.key}><Form.Item name={[field.name, 'minimumServices']} label="Từ số dịch vụ" rules={[{ required: true }]}><InputNumber min={2} max={20} precision={0} style={{ width: '100%' }} /></Form.Item><Form.Item name={[field.name, 'percent']} label="Giảm" rules={[{ required: true }]}><InputNumber min={0} max={100} addonAfter="%" style={{ width: '100%' }} /></Form.Item><div className="combo-tier-action"><Button danger onClick={() => remove(field.name)}>Xóa bậc</Button></div></div>)}<Button disabled={fields.length >= 10} onClick={() => add({ minimumServices: fields.length + 2, percent: 0 })}>Thêm bậc giảm</Button></div>}</Form.List>
      </Card>
      {isAdmin && <Button type="primary" htmlType="submit" icon={<SaveOutlined/>} loading={saving}>Lưu cấu hình báo giá</Button>}
    </Form>
  </Card>;
}

export function DiscountCodesPanel() {
  const { message } = App.useApp();
  const [rows, setRows] = useState<DiscountCodeRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<DiscountCodeRow | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();
  const isAdmin = getSession()?.user.role === 'ADMIN';
  const load = useCallback(async () => { setLoading(true); try { setRows((await request<DiscountCodeRow[]>('/quotation/discount-codes')).data); } catch (reason) { message.error(reason instanceof Error ? reason.message : 'Không tải được mã giảm giá'); } finally { setLoading(false); } }, [message]);
  useEffect(() => { void load(); }, [load]);
  const edit = (row?: DiscountCodeRow) => {
    setEditing(row || null);
    form.setFieldsValue(row ? { ...row, validity: row.startsAt || row.endsAt ? [row.startsAt ? dayjs(row.startsAt) : null, row.endsAt ? dayjs(row.endsAt) : null] : undefined } : { type: 'PERCENT', scope: 'TOTAL', value: 10, minimumSubtotal: 0, enabled: true });
    setOpen(true);
  };
  const save = async (values: Record<string, unknown>) => {
    setSaving(true);
    try {
      const validity = values.validity as [Dayjs | null, Dayjs | null] | undefined;
      const body = { ...values, validity: undefined, startsAt: validity?.[0]?.toISOString() || null, endsAt: validity?.[1]?.toISOString() || null, maxDiscount: values.maxDiscount || null, usageLimit: values.usageLimit || null };
      await request(`/quotation/discount-codes${editing ? `/${editing.id}` : ''}`, { method: editing ? 'PATCH' : 'POST', body });
      message.success(editing ? 'Đã cập nhật mã giảm giá' : 'Đã tạo mã giảm giá'); setOpen(false); form.resetFields(); await load();
    } catch (reason) { message.error(reason instanceof Error ? reason.message : 'Không thể lưu mã giảm giá'); }
    finally { setSaving(false); }
  };
  const toggle = async (row: DiscountCodeRow) => { try { await request(`/quotation/discount-codes/${row.id}`, { method: 'PATCH', body: { enabled: !row.enabled } }); message.success(row.enabled ? 'Đã tạm dừng mã' : 'Đã kích hoạt mã'); await load(); } catch (reason) { message.error(reason instanceof Error ? reason.message : 'Không thể đổi trạng thái'); } };
  return <>
    <Card className="discount-admin-card" title={`Mã giảm giá (${rows.length})`} extra={<Space><Button icon={<ReloadOutlined/>} onClick={() => void load()}>Làm mới</Button>{isAdmin && <Button type="primary" icon={<PlusOutlined/>} onClick={() => edit()}>Tạo mã</Button>}</Space>}>
      <Table rowKey="id" loading={loading} dataSource={rows} scroll={{ x: 1040 }} pagination={false} locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chưa có mã giảm giá"/> }} columns={[
        { title: 'Mã', dataIndex: 'code', width: 150, render: (value: string) => <Tag color="red">{value}</Tag> },
        { title: 'Tên chương trình', dataIndex: 'name', width: 190 },
        { title: 'Mức giảm', width: 220, render: (_: unknown, row: DiscountCodeRow) => <span><strong>{row.type === 'PERCENT' ? `${row.value}%` : vnd(row.value)}</strong>{row.scope === 'PRINTING' && <Tag color="blue" style={{ marginLeft: 6 }}>Tiền in</Tag>}{row.freeShipping && <Tag color="green" style={{ marginLeft: 6 }}>Freeship</Tag>}</span> },
        { title: 'Đơn tối thiểu', dataIndex: 'minimumSubtotal', width: 145, render: vnd },
        { title: 'Thời gian', width: 210, render: (_: unknown, row: DiscountCodeRow) => row.startsAt || row.endsAt ? `${row.startsAt ? dayjs(row.startsAt).format('DD/MM/YYYY') : 'Bây giờ'} — ${row.endsAt ? dayjs(row.endsAt).format('DD/MM/YYYY') : 'Không giới hạn'}` : 'Không giới hạn' },
        { title: 'Lượt dùng', width: 120, render: (_: unknown, row: DiscountCodeRow) => `${row.usageCount}${row.usageLimit ? ` / ${row.usageLimit}` : ''}` },
        { title: 'Trạng thái', width: 125, render: (_: unknown, row: DiscountCodeRow) => <Tag color={row.enabled ? 'green' : 'default'}>{row.enabled ? 'Đang bật' : 'Tạm dừng'}</Tag> },
        { title: '', fixed: 'right' as const, width: 150, render: (_: unknown, row: DiscountCodeRow) => isAdmin && <Space size={4}><Button type="text" icon={<EditOutlined/>} onClick={() => edit(row)}>Sửa</Button><Popconfirm title={row.enabled ? 'Tạm dừng mã này?' : 'Kích hoạt mã này?'} onConfirm={() => void toggle(row)}><Button type="text">{row.enabled ? 'Tắt' : 'Bật'}</Button></Popconfirm></Space> },
      ]}/>
    </Card>
    <Modal title={editing ? `Sửa mã ${editing.code}` : 'Tạo mã giảm giá'} open={open} onCancel={() => { setOpen(false); form.resetFields(); }} onOk={() => form.submit()} okText="Lưu mã" cancelText="Hủy" confirmLoading={saving} width={720} destroyOnHidden>
      <Form form={form} layout="vertical" onFinish={save}>
        <div className="form-pair"><Form.Item name="code" label="Mã giảm giá" normalize={(value) => normalizeDiscountCode(String(value || ''))} extra="Tự động viết hoa, bỏ dấu và khoảng trắng." rules={[{ required: true }, { pattern: /^[A-Z0-9_-]+$/, message: 'Chỉ dùng chữ, số, _ hoặc -' }]}><Input disabled={!!editing} maxLength={40} style={{ textTransform: 'uppercase' }}/></Form.Item><Form.Item name="name" label="Tên chương trình" rules={[{ required: true }]}><Input maxLength={120}/></Form.Item></div>
        <div className="form-pair"><Form.Item name="type" label="Loại giảm" rules={[{ required: true }]}><Select options={[{ value: 'PERCENT', label: 'Giảm theo phần trăm' }, { value: 'FIXED', label: 'Giảm số tiền trực tiếp' }]}/></Form.Item><Form.Item noStyle shouldUpdate={(before, after) => before.type !== after.type}>{({ getFieldValue }) => <Form.Item name="value" label={getFieldValue('type') === 'PERCENT' ? 'Phần trăm giảm' : 'Số tiền giảm'} rules={[{ required: true }]}><InputNumber min={1} max={getFieldValue('type') === 'PERCENT' ? 100 : undefined} step={getFieldValue('type') === 'PERCENT' ? 1 : 100000} addonAfter={getFieldValue('type') === 'PERCENT' ? '%' : 'đ'} style={{ width: '100%' }}/></Form.Item>}</Form.Item></div>
        <Form.Item name="scope" label="Phạm vi giảm" rules={[{ required: true }]}><Select options={[{ value: 'TOTAL', label: 'Toàn bộ báo giá' }, { value: 'PRINTING', label: 'Chỉ dịch vụ in / nhận ảnh' }]}/></Form.Item>
        <div className="form-pair"><Form.Item name="minimumSubtotal" label="Tổng tối thiểu"><InputNumber min={0} step={100000} addonAfter="đ" style={{ width: '100%' }}/></Form.Item><Form.Item name="maxDiscount" label="Giảm tối đa (không bắt buộc)"><InputNumber min={0} step={100000} addonAfter="đ" style={{ width: '100%' }}/></Form.Item></div>
        <div className="form-pair"><Form.Item name="validity" label="Thời gian áp dụng"><DatePicker.RangePicker showTime style={{ width: '100%' }}/></Form.Item><Form.Item name="usageLimit" label="Giới hạn lượt dùng"><InputNumber min={1} style={{ width: '100%' }} placeholder="Không giới hạn"/></Form.Item></div>
        <Form.Item name="freeShipping" valuePropName="checked"><Checkbox>Miễn phí vận chuyển (freeship)</Checkbox></Form.Item><Form.Item name="enabled" valuePropName="checked"><Checkbox>Kích hoạt ngay</Checkbox></Form.Item>
      </Form>
    </Modal>
  </>;
}

export function QuotationRequestsPanel() {
  const { message } = App.useApp();
  const reviewRef = useRef<HTMLDivElement>(null);
  const [requests, setRequests] = useState<QuoteRequest[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [statusFilter, setStatusFilter] = useState<string>();
  const [meta, setMeta] = useState<{ page: number; pageSize: number; total: number; totalPages: number }>();
  const [loading, setLoading] = useState(false);
  const [requestDetail, setRequestDetail] = useState<QuoteRequest | null>(null);
  const [scheduleRequest, setScheduleRequest] = useState<QuoteRequest | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [scheduleForm] = Form.useForm<{ period: [Dayjs, Dayjs] }>();
  const isAdmin = getSession()?.user.role === 'ADMIN';
  const load = useCallback(async () => { setLoading(true); try { const response = await request<QuoteRequest[]>(`/quotation/requests${query({ page, pageSize, status: statusFilter })}`); setRequests(response.data); setMeta(response.meta); refreshQuotationNotifications(); } catch (reason) { message.error(reason instanceof Error ? reason.message : 'Không tải được yêu cầu báo giá'); } finally { setLoading(false); } }, [message, page, pageSize, statusFilter]);
  useEffect(() => { void load(); }, [load]);
  const updateStatus = async (item: QuoteRequest, status: string) => { try { await request(`/quotation/requests/${item.id}/status`, { method: 'PATCH', body: { status } }); message.success('Đã cập nhật trạng thái'); await load(); } catch (reason) { message.error(reason instanceof Error ? reason.message : 'Không thể cập nhật'); } };
  const openSchedule = (item: QuoteRequest) => {
    const date = item.eventDate ? dayjs(item.eventDate).format('YYYY-MM-DD') : dayjs().add(1, 'day').format('YYYY-MM-DD');
    const start = dayjs(`${date}T${item.eventTime || '09:00'}`);
    const hours = item.quoteSnapshot.lines?.length ? Math.max(...item.quoteSnapshot.lines.map(line => line.durationHours || 2)) : Number(item.quoteSnapshot.selection?.hours) || 2;
    scheduleForm.setFieldsValue({ period: [start, start.add(hours, 'hour')] });
    setScheduleRequest(item);
  };
  const confirmSchedule = async ({ period }: { period: [Dayjs, Dayjs] }) => {
    if (!scheduleRequest) return;
    setConfirming(true);
    try {
      await request(`/quotation/requests/${scheduleRequest.id}/confirm`, { method: 'POST', body: { startAt: period[0].toISOString(), endAt: period[1].toISOString() } });
      message.success(`Đã chốt lịch cho yêu cầu ${scheduleRequest.code}`);
      setScheduleRequest(null); setRequestDetail(null); scheduleForm.resetFields(); await load();
    } catch (reason) { message.error(reason instanceof Error ? reason.message : 'Không thể chốt lịch'); }
    finally { setConfirming(false); }
  };
  const exportPdf = async () => {
    if (!requestDetail || !reviewRef.current) return;
    setExportingPdf(true);
    try {
      await downloadQuotationPdf(reviewRef.current, requestDetail.code);
      message.success('Đã tải báo giá PDF');
    } catch (reason) { message.error(reason instanceof Error ? reason.message : 'Không thể tạo file PDF'); }
    finally { setExportingPdf(false); }
  };
  const priceTag = (status?: QuoteSnapshot['priceStatus']) => status === 'REFERENCE' ? <Tag color="blue">Giá tham khảo</Tag> : status === 'CONTACT_ONLY' ? <Tag color="orange">Cần xác nhận giá</Tag> : <Tag color="green">Giá chính thức</Tag>;
  const selectionItems = (snapshot: QuoteSnapshot) => {
    const selection = snapshot.selection || {};
    const labels: Record<string, string> = { packageCode: 'Gói dịch vụ', hours: 'Thời lượng', distanceKm: 'Quãng đường', printQuantity: 'Số ảnh in', guideCount: 'Nhân sự hướng dẫn (cũ)', guideHours: 'Giờ hướng dẫn (cũ)', supervisorCount: 'Giám sát / vận hành', supportCount: 'Số hướng dẫn', femaleOnly: 'Yêu cầu nhân sự', regionName: 'Khu vực', addOnSelected: 'Dịch vụ thêm' };
    return Object.entries(selection).filter(([key, value]) => labels[key] && value !== undefined && value !== null && value !== '').map(([key, value]) => ({ key, label: labels[key], children: key === 'hours' || key === 'guideHours' ? `${value} giờ` : key === 'distanceKm' ? `${value} km` : key === 'supervisorCount' ? '1 người (cố định)' : key === 'femaleOnly' ? (value ? 'Full nữ' : 'Không yêu cầu') : key === 'addOnSelected' ? (value ? 'Có' : 'Không') : String(value) }));
  };
  const statusSelect = (row: QuoteRequest, mobile = false) => <Select aria-label={`Trạng thái yêu cầu ${row.code}`} value={row.status} disabled={!!row.eventId} className={mobile ? 'quotation-mobile-status' : undefined} style={mobile ? undefined : { width: 175 }} options={quotationStatusOptions.map(option => ({ ...option, disabled: option.value === 'CONFIRMED' && row.status !== 'CONTACTED' && !row.eventId }))} onChange={value => { if (value === 'CONFIRMED' && !row.eventId) openSchedule(row); else void updateStatus(row, value); }}/>;
  return <>
    <Card className="quotation-requests-card" title={`Yêu cầu báo giá (${meta?.total ?? '—'})`} extra={<Button icon={<ReloadOutlined/>} onClick={() => void load()}>Làm mới</Button>}>
      <div className="equipment-filters" style={{ marginBottom: 16 }}>
        <Select allowClear placeholder="Lọc theo trạng thái" value={statusFilter} onChange={(value) => { setStatusFilter(value); setPage(1); }} style={{ width: 220 }} options={quotationStatusOptions}/>
      </div>
      <div className="quotation-desktop-table"><Table rowKey="id" loading={loading} dataSource={requests} pagination={false} tableLayout="fixed" scroll={{ x: 1280 }} columns={[{ title: 'Mã', dataIndex: 'code', width: 90 }, { title: 'Ngày tạo', width: 145, render: (_, row) => dayjs(row.createdAt).format('DD/MM/YYYY HH:mm') }, { title: 'Khách hàng', width: 160, render: (_, row) => <><strong>{row.customerName}</strong><br/><Typography.Text type="secondary">{row.phone}</Typography.Text></> }, { title: 'Dịch vụ', width: 120, ellipsis: true, render: (_, row) => row.quoteSnapshot?.serviceName || '—' }, { title: 'Địa điểm', width: 250, dataIndex: 'venue', ellipsis: true }, { title: 'Loại giá', width: 135, render: (_, row) => priceTag(row.quoteSnapshot?.priceStatus) }, { title: 'Tổng thanh toán', width: 150, render: (_, row) => row.quoteSnapshot?.total == null ? <Typography.Text type="warning">Liên hệ báo giá</Typography.Text> : vnd(row.quoteSnapshot.total) }, { title: 'Trạng thái', width: 175, render: (_, row) => statusSelect(row) }, { title: '', fixed: 'right', width: 60, render: (_, row) => <Button type="text" aria-label={`Review yêu cầu ${row.code}`} icon={<EyeOutlined/>} onClick={() => setRequestDetail(row)}/> }]}/></div>
      <div className="quotation-mobile-list" aria-label="Danh sách yêu cầu báo giá">{loading ? <div className="quotation-mobile-loading"><Spin/><span>Đang tải yêu cầu…</span></div> : requests.length ? requests.map(row => <article className="quotation-mobile-card" key={row.id}><div className="quotation-mobile-card-main"><div className="quotation-mobile-card-head"><strong>{row.code}</strong>{priceTag(row.quoteSnapshot?.priceStatus)}</div><small className="quotation-mobile-created">Ngày tạo: {dayjs(row.createdAt).format('DD/MM/YYYY HH:mm')}</small><h3>{row.customerName}</h3><a href={`tel:${row.phone}`}>{row.phone}</a><dl><div><dt>Dịch vụ</dt><dd>{row.quoteSnapshot?.serviceName || '—'}</dd></div><div><dt>Địa điểm</dt><dd>{row.venue}</dd></div><div><dt>Tổng dự kiến</dt><dd>{row.quoteSnapshot?.total == null ? 'Liên hệ báo giá' : vnd(row.quoteSnapshot.total)}</dd></div></dl></div><div className="quotation-mobile-card-actions">{statusSelect(row, true)}<Button icon={<EyeOutlined/>} onClick={() => setRequestDetail(row)}>Review</Button></div></article>) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chưa có yêu cầu báo giá"/>}</div>
      {!!meta && meta.total > 0 && <Pagination current={meta.page} pageSize={meta.pageSize} total={meta.total} showSizeChanger pageSizeOptions={[10, 20, 30]} hideOnSinglePage onChange={(nextPage, nextPageSize) => { setPage(nextPage); setPageSize(nextPageSize); }}/>}
    </Card>
    <Modal className="quotation-review-modal" width={900} title={null} open={!!requestDetail} onCancel={() => setRequestDetail(null)} footer={requestDetail ? <div className="quotation-review-actions"><Button icon={<DownloadOutlined/>} loading={exportingPdf} onClick={() => void exportPdf()}>Tải PDF</Button><Button onClick={() => setRequestDetail(null)}>Đóng</Button>{isAdmin && !requestDetail.eventId && requestDetail.status === 'CONTACTED' && <Button type="primary" icon={<CalendarOutlined/>} onClick={() => openSchedule(requestDetail)}>Xác nhận & khóa lịch</Button>}{requestDetail.eventId && <Button disabled icon={<CheckCircleOutlined/>}>Đã khóa lịch</Button>}</div> : null}>
      {requestDetail && <div ref={reviewRef} className="quotation-review">
        <header className="quotation-review-header"><div><span>YÊU CẦU BÁO GIÁ</span><h2>{requestDetail.code}</h2><Typography.Text type="secondary">Gửi lúc {dayjs(requestDetail.createdAt).format('DD/MM/YYYY HH:mm')}</Typography.Text></div><Space wrap>{priceTag(requestDetail.quoteSnapshot.priceStatus)}<Tag color={statusColors[requestDetail.status]}>{quotationStatusLabels[requestDetail.status] || requestDetail.status}</Tag></Space></header>
        <section className="quotation-review-section"><h3>Khách hàng</h3><Descriptions column={{ xs: 1, sm: 2 }} items={[{ key: 'name', label: 'Họ tên', children: <strong>{requestDetail.customerName}</strong> }, { key: 'phone', label: 'Điện thoại', children: <Typography.Link href={`tel:${requestDetail.phone}`}>{requestDetail.phone}</Typography.Link> }, { key: 'email', label: 'Email', children: requestDetail.email ? <Typography.Link href={`mailto:${requestDetail.email}`}>{requestDetail.email}</Typography.Link> : '—' }]}/></section>
        <section className="quotation-review-section"><h3>Thông tin sự kiện</h3><div className={requestDetail.quoteSnapshot.lines?.length ? "quotation-cart-event" : "quotation-event-overview"}>{!requestDetail.quoteSnapshot.lines?.length && requestDetail.serviceImage && <QuotationServiceImage image={requestDetail.serviceImage} serviceName={requestDetail.quoteSnapshot.serviceName || 'Dịch vụ'} />}<Descriptions column={{ xs: 1, sm: 2 }} items={[{ key: 'service', label: 'Dịch vụ', children: <strong>{requestDetail.quoteSnapshot.serviceName || '—'}</strong> }, { key: 'date', label: 'Ngày dự kiến', children: requestDetail.eventDate ? dayjs(requestDetail.eventDate).format('DD/MM/YYYY') : 'Chưa xác định' }, { key: 'time', label: requestDetail.eventTime ? 'Giờ dự kiến' : 'Giờ dự kiến', children: requestDetail.eventTime || 'Chưa xác định' }, { key: 'venue', label: 'Địa điểm', span: 2, children: requestDetail.venue }, ...selectionItems(requestDetail.quoteSnapshot)]}/></div></section>
        {requestDetail.quoteSnapshot.lines?.map(line => <section className="quotation-review-section quotation-cart-line" key={line.lineId}>
          <h3>{line.serviceName}</h3><div className="quotation-event-overview">
            {requestDetail.serviceImages?.find(image => image.serviceId === line.serviceId) && <QuotationServiceImage image={requestDetail.serviceImages.find(image => image.serviceId === line.serviceId)!} serviceName={line.serviceName || 'Dịch vụ'} />}
            <div><Descriptions column={1} items={[{ key: 'duration', label: 'Thời lượng', children: line.durationHours ? `${line.durationHours} giờ` : 'Cần xác nhận' }, ...selectionItems(line).filter(item => !['hours', 'distanceKm', 'supervisorCount'].includes(item.key))]} /><strong>{line.subtotal == null ? 'Liên hệ báo giá' : `Phí dịch vụ: ${vnd(line.subtotal)}`}</strong></div>
          </div>
        </section>)}
        <section className="quotation-review-section quotation-price-section"><div className="quotation-section-title"><h3>Chi tiết báo giá</h3>{priceTag(requestDetail.quoteSnapshot.priceStatus)}</div><div className="quotation-items-table"><Table size="small" rowKey="id" pagination={false} tableLayout="fixed" dataSource={requestDetail.quoteSnapshot.items || []} locale={{ emptyText: requestDetail.quoteSnapshot.priceStatus === 'CONTACT_ONLY' ? 'Báo giá sẽ được xác nhận khi liên hệ khách hàng' : 'Chưa có hạng mục' }} columns={[{ title: 'Hạng mục', dataIndex: 'label' }, { title: 'Thành tiền', dataIndex: 'amount', width: 180, align: 'right', render: vnd }]}/></div><div className="quotation-items-mobile">{requestDetail.quoteSnapshot.items?.length ? requestDetail.quoteSnapshot.items.map(item => <div key={item.id}><span>{item.label}</span><strong>{vnd(item.amount)}</strong></div>) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={requestDetail.quoteSnapshot.priceStatus === 'CONTACT_ONLY' ? 'Báo giá sẽ được xác nhận khi liên hệ' : 'Chưa có hạng mục'}/>}</div>{requestDetail.quoteSnapshot.discount && <div className="quotation-discount-row"><span><Tag color="green">{requestDetail.quoteSnapshot.discount.code}</Tag>{requestDetail.quoteSnapshot.discount.name}</span><strong>-{vnd(requestDetail.quoteSnapshot.discount.amount)}</strong></div>}<div className="quotation-total"><span>Tổng thanh toán{requestDetail.quoteSnapshot.discount && <small>Tạm tính trước ưu đãi: {vnd(requestDetail.quoteSnapshot.subtotal)}</small>}{requestDetail.quoteSnapshot.taxableAmount != null && <small>Tạm tính sau ưu đãi: {vnd(requestDetail.quoteSnapshot.taxableAmount)}</small>}{requestDetail.quoteSnapshot.vatAmount != null && <small>VAT {requestDetail.quoteSnapshot.vatEnabled ? `${requestDetail.quoteSnapshot.vatRate ?? 0}%` : '(không áp dụng)'}: {vnd(requestDetail.quoteSnapshot.vatAmount)}</small>}</span><strong>{requestDetail.quoteSnapshot.total == null ? 'Liên hệ báo giá' : vnd(requestDetail.quoteSnapshot.total)}</strong></div></section>
        {requestDetail.notes && <section className="quotation-review-section"><h3>Ghi chú của khách hàng</h3><p className="quotation-customer-note">{requestDetail.notes}</p></section>}
        {requestDetail.eventId && <Alert type="success" showIcon message="Yêu cầu đã được chốt lịch" description="Sự kiện đã được tạo trong hệ thống và sẵn sàng để phân công nhân sự."/>}
      </div>}
    </Modal>
    <Modal className="quotation-schedule-modal" title={`Xác nhận & khóa lịch — ${scheduleRequest?.code || ''}`} open={!!scheduleRequest} onCancel={() => { setScheduleRequest(null); scheduleForm.resetFields(); }} onOk={() => scheduleForm.submit()} okText="Xác nhận & khóa lịch" cancelText="Hủy" confirmLoading={confirming} destroyOnHidden>
      <Alert type="info" showIcon message="Sự kiện sẽ được tạo ở trạng thái Đã duyệt" description="Sau khi chốt, yêu cầu báo giá chuyển sang Đã xác nhận và không thể tạo lịch lần hai."/>
      <Form form={scheduleForm} layout="vertical" onFinish={confirmSchedule} className="quotation-schedule-form"><Form.Item name="period" label="Thời gian diễn ra" rules={[{ required: true, message: 'Chọn thời gian bắt đầu và kết thúc' }]}><DatePicker.RangePicker showTime={{ format: 'HH:mm' }} format="DD/MM/YYYY HH:mm" minuteStep={15} style={{ width: '100%' }}/></Form.Item><Descriptions size="small" column={1} items={[{ key: 'customer', label: 'Khách hàng', children: scheduleRequest?.customerName }, { key: 'service', label: 'Dịch vụ', children: scheduleRequest?.quoteSnapshot.serviceName }, { key: 'venue', label: 'Địa điểm', children: scheduleRequest?.venue }]}/></Form>
    </Modal>
  </>;
}
