#[cfg(target_os = "windows")]
mod win_blur {
    use core::ffi::c_void;
    use std::cell::RefCell;
    use std::collections::HashMap;
    use std::marker::PhantomData;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Mutex;
    use tauri::WebviewWindow;
    use windows::core::{
        self as wc, GUID, HSTRING, IInspectable, IInspectable_Vtbl, IUnknown, IUnknownImpl,
        IUnknown_Vtbl, Interface, PCWSTR, Result,
    };
    use windows::Foundation::Collections::{IIterable, IIterable_Vtbl, IIterator, IIterator_Vtbl};
    use windows::Foundation::Numerics::Vector2;
    use windows::Foundation::{IPropertyValue, PropertyValue};
    use windows::Graphics::Effects::{
        IGraphicsEffect, IGraphicsEffectSource, IGraphicsEffectSource_Vtbl, IGraphicsEffect_Vtbl,
    };
    use windows::System::{DispatcherQueue, DispatcherQueueController};
    use windows::UI::Composition::Desktop::DesktopWindowTarget;
    use windows::UI::Composition::{
        CompositionBackdropBrush, CompositionEffectBrush, CompositionEffectFactory,
        CompositionEffectFactoryLoadStatus, CompositionEffectSourceParameter,
        CompositionRoundedRectangleGeometry, Compositor, SpriteVisual,
    };
    use windows::Win32::Foundation::{BOOL, E_FAIL, E_INVALIDARG, HWND, RECT};
    use windows::Win32::Graphics::Direct2D::Common::D2D1_BORDER_MODE_HARD;
    use windows::Win32::Graphics::Direct2D::{
        CLSID_D2D1GaussianBlur, D2D1_GAUSSIANBLUR_OPTIMIZATION_BALANCED,
        D2D1_GAUSSIANBLUR_PROP_BORDER_MODE, D2D1_GAUSSIANBLUR_PROP_OPTIMIZATION,
        D2D1_GAUSSIANBLUR_PROP_STANDARD_DEVIATION,
    };
    use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_USE_HOSTBACKDROPBRUSH};
    use windows::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress};
    use windows::Win32::System::WinRT::Composition::ICompositorDesktopInterop;
    use windows::Win32::System::WinRT::Graphics::Direct2D::{
        IGraphicsEffectD2D1Interop, IGraphicsEffectD2D1Interop_Vtbl,
        GRAPHICS_EFFECT_PROPERTY_MAPPING, GRAPHICS_EFFECT_PROPERTY_MAPPING_DIRECT,
    };
    use windows::Win32::System::WinRT::{
        CreateDispatcherQueueController, DispatcherQueueOptions, DQTAT_COM_NONE,
        DQTYPE_THREAD_CURRENT,
    };
    use windows::Win32::UI::HiDpi::GetDpiForWindow;
    use windows::Win32::UI::WindowsAndMessaging::GetClientRect;

    struct EffectRuntimeName;
    impl wc::RuntimeName for EffectRuntimeName {
        const NAME: &'static str = "Windows.Graphics.Effects.IGraphicsEffect";
    }

    struct EffectSourceRuntimeName;
    impl wc::RuntimeName for EffectSourceRuntimeName {
        const NAME: &'static str = "Windows.Graphics.Effects.IGraphicsEffectSource";
    }

    struct IterableRuntimeName;
    impl wc::RuntimeName for IterableRuntimeName {
        const NAME: &'static str = "Windows.Foundation.Collections.IIterable";
    }

    struct IteratorRuntimeName;
    impl wc::RuntimeName for IteratorRuntimeName {
        const NAME: &'static str = "Windows.Foundation.Collections.IIterator";
    }

    // ---- COM GaussianBlurEffect ----

    #[cfg(test)]
    static TEST_EFFECT_ID_HITS: std::sync::atomic::AtomicUsize =
        std::sync::atomic::AtomicUsize::new(0);
    #[cfg(test)]
    static TEST_PROP_MAP_HITS: std::sync::atomic::AtomicUsize =
        std::sync::atomic::AtomicUsize::new(0);
    #[cfg(test)]
    static TEST_GET_PROP_HITS: std::sync::atomic::AtomicUsize =
        std::sync::atomic::AtomicUsize::new(0);
    #[cfg(test)]
    static TEST_GET_SOURCE_HITS: std::sync::atomic::AtomicUsize =
        std::sync::atomic::AtomicUsize::new(0);

    struct GaussianBlurEffect {
        name: Mutex<HSTRING>,
        blur_amount: f32,
        source: IGraphicsEffectSource,
    }

    #[repr(C)]
    #[allow(non_camel_case_types)]
    struct GaussianBlurEffect_Impl {
        identity: &'static IInspectable_Vtbl,
        vtables: (
            &'static IGraphicsEffect_Vtbl,
            &'static IGraphicsEffectSource_Vtbl,
            &'static IGraphicsEffectD2D1Interop_Vtbl,
        ),
        this: GaussianBlurEffect,
        count: wc::imp::WeakRefCount,
    }

    impl GaussianBlurEffect_Impl {
        const IDENTITY: IInspectable_Vtbl =
            IInspectable_Vtbl::new::<Self, EffectRuntimeName, 0>();
        const VTABLES: (
            IGraphicsEffect_Vtbl,
            IGraphicsEffectSource_Vtbl,
            IGraphicsEffectD2D1Interop_Vtbl,
        ) = (
            IGraphicsEffect_Vtbl {
                base__: IInspectable_Vtbl::new::<Self, EffectRuntimeName, -1>(),
                Name: Self::effect_name,
                SetName: Self::effect_set_name,
            },
            IGraphicsEffectSource_Vtbl {
                base__: IInspectable_Vtbl::new::<Self, EffectSourceRuntimeName, -2>(),
            },
            IGraphicsEffectD2D1Interop_Vtbl {
                base__: IUnknown_Vtbl::new::<Self, -3>(),
                GetEffectId: Self::get_effect_id,
                GetNamedPropertyMapping: Self::get_named_property_mapping,
                GetPropertyCount: Self::get_property_count,
                GetProperty: Self::get_property,
                GetSource: Self::get_source,
                GetSourceCount: Self::get_source_count,
            },
        );

        unsafe extern "system" fn effect_name(
            this: *mut c_void,
            result: *mut core::mem::MaybeUninit<HSTRING>,
        ) -> wc::HRESULT {
            if result.is_null() {
                return wc::imp::E_POINTER;
            }
            let me = &*((this as *const *const ()).offset(-1) as *const Self);
            let val = me.this.name.lock().map(|g| g.clone()).unwrap_or_default();
            result.write(core::mem::transmute_copy(&val));
            core::mem::forget(val);
            wc::HRESULT(0)
        }

        unsafe extern "system" fn effect_set_name(
            this: *mut c_void,
            name: core::mem::MaybeUninit<HSTRING>,
        ) -> wc::HRESULT {
            let me = &*((this as *const *const ()).offset(-1) as *const Self);
            let name_ref: &HSTRING = core::mem::transmute(&name);
            if let Ok(mut guard) = me.this.name.lock() {
                *guard = name_ref.clone();
            }
            wc::HRESULT(0)
        }

        unsafe extern "system" fn get_effect_id(_this: *mut c_void, id: *mut GUID) -> wc::HRESULT {
            if id.is_null() {
                return wc::imp::E_POINTER;
            }
            *id = CLSID_D2D1GaussianBlur;
            #[cfg(test)]
            TEST_EFFECT_ID_HITS.fetch_add(1, Ordering::Relaxed);
            wc::HRESULT(0)
        }

        unsafe extern "system" fn get_named_property_mapping(
            _this: *mut c_void,
            name: PCWSTR,
            index: *mut u32,
            mapping: *mut GRAPHICS_EFFECT_PROPERTY_MAPPING,
        ) -> wc::HRESULT {
            if name.is_null() || index.is_null() || mapping.is_null() {
                return E_INVALIDARG;
            }
            let prop_name = name.to_string().unwrap_or_default();
            if prop_name.eq_ignore_ascii_case("BlurAmount") {
                *index = D2D1_GAUSSIANBLUR_PROP_STANDARD_DEVIATION.0 as u32;
                *mapping = GRAPHICS_EFFECT_PROPERTY_MAPPING_DIRECT;
                #[cfg(test)]
                TEST_PROP_MAP_HITS.fetch_add(1, Ordering::Relaxed);
                wc::HRESULT(0)
            } else if prop_name.eq_ignore_ascii_case("Optimization") {
                *index = D2D1_GAUSSIANBLUR_PROP_OPTIMIZATION.0 as u32;
                *mapping = GRAPHICS_EFFECT_PROPERTY_MAPPING_DIRECT;
                wc::HRESULT(0)
            } else if prop_name.eq_ignore_ascii_case("BorderMode") {
                *index = D2D1_GAUSSIANBLUR_PROP_BORDER_MODE.0 as u32;
                *mapping = GRAPHICS_EFFECT_PROPERTY_MAPPING_DIRECT;
                wc::HRESULT(0)
            } else {
                E_INVALIDARG
            }
        }

        unsafe extern "system" fn get_property_count(
            _this: *mut c_void,
            count: *mut u32,
        ) -> wc::HRESULT {
            if count.is_null() {
                return wc::imp::E_POINTER;
            }
            *count = 3;
            wc::HRESULT(0)
        }

        unsafe extern "system" fn get_property(
            this: *mut c_void,
            index: u32,
            value: *mut *mut c_void,
        ) -> wc::HRESULT {
            if value.is_null() {
                return wc::imp::E_POINTER;
            }
            let me = &*((this as *const *const ()).offset(-3) as *const Self);
            let prop_res: Result<IPropertyValue> = match index {
                0 => PropertyValue::CreateSingle(me.this.blur_amount).and_then(|v| v.cast()),
                1 => PropertyValue::CreateUInt32(D2D1_GAUSSIANBLUR_OPTIMIZATION_BALANCED.0 as u32)
                    .and_then(|v| v.cast()),
                2 => PropertyValue::CreateUInt32(D2D1_BORDER_MODE_HARD.0 as u32)
                    .and_then(|v| v.cast()),
                _ => Err(E_INVALIDARG.into()),
            };
            match prop_res {
                Ok(pv) => {
                    *value = core::mem::transmute(pv);
                    #[cfg(test)]
                    TEST_GET_PROP_HITS.fetch_add(1, Ordering::Relaxed);
                    wc::HRESULT(0)
                }
                Err(err) => err.into(),
            }
        }

        unsafe extern "system" fn get_source(
            this: *mut c_void,
            index: u32,
            source: *mut *mut c_void,
        ) -> wc::HRESULT {
            if source.is_null() {
                return wc::imp::E_POINTER;
            }
            if index != 0 {
                return E_INVALIDARG;
            }
            let me = &*((this as *const *const ()).offset(-3) as *const Self);
            let cloned: IGraphicsEffectSource = me.this.source.clone();
            *source = core::mem::transmute(cloned);
            #[cfg(test)]
            TEST_GET_SOURCE_HITS.fetch_add(1, Ordering::Relaxed);
            wc::HRESULT(0)
        }

        unsafe extern "system" fn get_source_count(
            _this: *mut c_void,
            count: *mut u32,
        ) -> wc::HRESULT {
            if count.is_null() {
                return wc::imp::E_POINTER;
            }
            *count = 1;
            wc::HRESULT(0)
        }
    }

    impl wc::ComObjectInner for GaussianBlurEffect {
        type Outer = GaussianBlurEffect_Impl;

        fn into_object(self) -> wc::ComObject<Self> {
            let boxed = wc::imp::Box::new(GaussianBlurEffect_Impl {
                identity: &GaussianBlurEffect_Impl::IDENTITY,
                vtables: (
                    &GaussianBlurEffect_Impl::VTABLES.0,
                    &GaussianBlurEffect_Impl::VTABLES.1,
                    &GaussianBlurEffect_Impl::VTABLES.2,
                ),
                this: self,
                count: wc::imp::WeakRefCount::new(),
            });
            unsafe {
                let ptr = wc::imp::Box::into_raw(boxed);
                wc::ComObject::from_raw(core::ptr::NonNull::new_unchecked(ptr))
            }
        }
    }

    impl IUnknownImpl for GaussianBlurEffect_Impl {
        type Impl = GaussianBlurEffect;

        fn get_impl(&self) -> &Self::Impl {
            &self.this
        }

        fn get_impl_mut(&mut self) -> &mut Self::Impl {
            &mut self.this
        }

        fn is_reference_count_one(&self) -> bool {
            self.count.is_one()
        }

        fn into_inner(self) -> Self::Impl {
            self.this
        }

        unsafe fn QueryInterface(
            &self,
            iid: *const GUID,
            interface: *mut *mut c_void,
        ) -> wc::HRESULT {
            if iid.is_null() || interface.is_null() {
                return wc::imp::E_POINTER;
            }
            let iid = &*iid;
            let ptr: *mut c_void = if iid == &IUnknown::IID
                || iid == &IInspectable::IID
                || iid == &<wc::imp::IAgileObject as Interface>::IID
            {
                &self.identity as *const _ as *mut _
            } else if iid == &IGraphicsEffect::IID {
                &self.vtables.0 as *const _ as *mut _
            } else if iid == &IGraphicsEffectSource::IID {
                &self.vtables.1 as *const _ as *mut _
            } else if iid == &IGraphicsEffectD2D1Interop::IID {
                &self.vtables.2 as *const _ as *mut _
            } else {
                core::ptr::null_mut()
            };
            if !ptr.is_null() {
                *interface = ptr;
                self.count.add_ref();
                return wc::HRESULT(0);
            }
            let ptr = self.count.query(iid, &self.identity as *const _ as *mut _);
            *interface = ptr;
            if ptr.is_null() {
                wc::imp::E_NOINTERFACE
            } else {
                wc::HRESULT(0)
            }
        }

        fn AddRef(&self) -> u32 {
            self.count.add_ref()
        }

        unsafe fn Release(self_: *mut Self) -> u32 {
            let remaining = (*self_).count.release();
            if remaining == 0 {
                _ = wc::imp::Box::from_raw(self_);
            }
            remaining
        }

        unsafe fn GetTrustLevel(&self, value: *mut i32) -> wc::HRESULT {
            if value.is_null() {
                return wc::imp::E_POINTER;
            }
            *value = 0;
            wc::HRESULT(0)
        }

        unsafe fn from_inner_ref(inner: &Self::Impl) -> &Self {
            &*((inner as *const Self::Impl as *const *const c_void).sub(4) as *const Self)
        }

        fn to_object(&self) -> wc::ComObject<Self::Impl> {
            self.count.add_ref();
            unsafe {
                wc::ComObject::from_raw(core::ptr::NonNull::new_unchecked(
                    self as *const Self as *mut Self,
                ))
            }
        }

        const INNER_OFFSET_IN_POINTERS: usize = 4;
    }

    impl wc::ComObjectInterface<IGraphicsEffect> for GaussianBlurEffect_Impl {
        fn as_interface_ref(&self) -> wc::InterfaceRef<'_, IGraphicsEffect> {
            unsafe { core::mem::transmute(&self.vtables.0) }
        }
    }

    impl From<GaussianBlurEffect> for IGraphicsEffect {
        fn from(this: GaussianBlurEffect) -> Self {
            wc::ComObject::new(this).into_interface()
        }
    }

    // ---- COM SingleStringIterable / SingleStringIterator ----

    struct SingleStringIterable(HSTRING);

    #[repr(C)]
    #[allow(non_camel_case_types)]
    struct SingleStringIterable_Impl {
        identity: &'static IInspectable_Vtbl,
        vtables: (&'static IIterable_Vtbl<HSTRING>,),
        this: SingleStringIterable,
        count: wc::imp::WeakRefCount,
    }

    impl SingleStringIterable_Impl {
        const IDENTITY: IInspectable_Vtbl =
            IInspectable_Vtbl::new::<Self, IterableRuntimeName, 0>();
        const VTABLES: (IIterable_Vtbl<HSTRING>,) = (IIterable_Vtbl {
            base__: IInspectable_Vtbl::new::<Self, IterableRuntimeName, -1>(),
            First: Self::first,
            T: PhantomData,
        },);

        unsafe extern "system" fn first(
            this: *mut c_void,
            result: *mut *mut c_void,
        ) -> wc::HRESULT {
            if result.is_null() {
                return wc::imp::E_POINTER;
            }
            let me = &*((this as *const *const ()).offset(-1) as *const Self);
            let iter: IIterator<HSTRING> = SingleStringIterator {
                value: me.this.0.clone(),
                has_current: AtomicBool::new(true),
            }
            .into();
            *result = core::mem::transmute(iter);
            wc::HRESULT(0)
        }
    }

    impl wc::ComObjectInner for SingleStringIterable {
        type Outer = SingleStringIterable_Impl;

        fn into_object(self) -> wc::ComObject<Self> {
            let boxed = wc::imp::Box::new(SingleStringIterable_Impl {
                identity: &SingleStringIterable_Impl::IDENTITY,
                vtables: (&SingleStringIterable_Impl::VTABLES.0,),
                this: self,
                count: wc::imp::WeakRefCount::new(),
            });
            unsafe {
                let ptr = wc::imp::Box::into_raw(boxed);
                wc::ComObject::from_raw(core::ptr::NonNull::new_unchecked(ptr))
            }
        }
    }

    impl IUnknownImpl for SingleStringIterable_Impl {
        type Impl = SingleStringIterable;

        fn get_impl(&self) -> &Self::Impl {
            &self.this
        }

        fn get_impl_mut(&mut self) -> &mut Self::Impl {
            &mut self.this
        }

        fn is_reference_count_one(&self) -> bool {
            self.count.is_one()
        }

        fn into_inner(self) -> Self::Impl {
            self.this
        }

        unsafe fn QueryInterface(
            &self,
            iid: *const GUID,
            interface: *mut *mut c_void,
        ) -> wc::HRESULT {
            if iid.is_null() || interface.is_null() {
                return wc::imp::E_POINTER;
            }
            let iid = &*iid;
            let ptr: *mut c_void = if iid == &IUnknown::IID
                || iid == &IInspectable::IID
                || iid == &<wc::imp::IAgileObject as Interface>::IID
            {
                &self.identity as *const _ as *mut _
            } else if iid == &<IIterable<HSTRING> as Interface>::IID {
                &self.vtables.0 as *const _ as *mut _
            } else {
                core::ptr::null_mut()
            };
            if !ptr.is_null() {
                *interface = ptr;
                self.count.add_ref();
                return wc::HRESULT(0);
            }
            let ptr = self.count.query(iid, &self.identity as *const _ as *mut _);
            *interface = ptr;
            if ptr.is_null() {
                wc::imp::E_NOINTERFACE
            } else {
                wc::HRESULT(0)
            }
        }

        fn AddRef(&self) -> u32 {
            self.count.add_ref()
        }

        unsafe fn Release(self_: *mut Self) -> u32 {
            let remaining = (*self_).count.release();
            if remaining == 0 {
                _ = wc::imp::Box::from_raw(self_);
            }
            remaining
        }

        unsafe fn GetTrustLevel(&self, value: *mut i32) -> wc::HRESULT {
            if value.is_null() {
                return wc::imp::E_POINTER;
            }
            *value = 0;
            wc::HRESULT(0)
        }

        unsafe fn from_inner_ref(inner: &Self::Impl) -> &Self {
            &*((inner as *const Self::Impl as *const *const c_void).sub(2) as *const Self)
        }

        fn to_object(&self) -> wc::ComObject<Self::Impl> {
            self.count.add_ref();
            unsafe {
                wc::ComObject::from_raw(core::ptr::NonNull::new_unchecked(
                    self as *const Self as *mut Self,
                ))
            }
        }

        const INNER_OFFSET_IN_POINTERS: usize = 2;
    }

    impl wc::ComObjectInterface<IIterable<HSTRING>> for SingleStringIterable_Impl {
        fn as_interface_ref(&self) -> wc::InterfaceRef<'_, IIterable<HSTRING>> {
            unsafe { core::mem::transmute(&self.vtables.0) }
        }
    }

    impl From<SingleStringIterable> for IIterable<HSTRING> {
        fn from(this: SingleStringIterable) -> Self {
            wc::ComObject::new(this).into_interface()
        }
    }

    struct SingleStringIterator {
        value: HSTRING,
        has_current: AtomicBool,
    }

    #[repr(C)]
    #[allow(non_camel_case_types)]
    struct SingleStringIterator_Impl {
        identity: &'static IInspectable_Vtbl,
        vtables: (&'static IIterator_Vtbl<HSTRING>,),
        this: SingleStringIterator,
        count: wc::imp::WeakRefCount,
    }

    impl SingleStringIterator_Impl {
        const IDENTITY: IInspectable_Vtbl =
            IInspectable_Vtbl::new::<Self, IteratorRuntimeName, 0>();
        const VTABLES: (IIterator_Vtbl<HSTRING>,) = (IIterator_Vtbl {
            base__: IInspectable_Vtbl::new::<Self, IteratorRuntimeName, -1>(),
            Current: Self::current,
            HasCurrent: Self::has_current,
            MoveNext: Self::move_next,
            GetMany: Self::get_many,
            T: PhantomData,
        },);

        unsafe extern "system" fn current(
            this: *mut c_void,
            result: *mut wc::AbiType<HSTRING>,
        ) -> wc::HRESULT {
            if result.is_null() {
                return wc::imp::E_POINTER;
            }
            let me = &*((this as *const *const ()).offset(-1) as *const Self);
            if me.this.has_current.load(Ordering::Relaxed) {
                let val = me.this.value.clone();
                result.write(core::mem::transmute_copy(&val));
                core::mem::forget(val);
                wc::HRESULT(0)
            } else {
                windows::Win32::Foundation::E_BOUNDS
            }
        }

        unsafe extern "system" fn has_current(
            this: *mut c_void,
            result: *mut bool,
        ) -> wc::HRESULT {
            if result.is_null() {
                return wc::imp::E_POINTER;
            }
            let me = &*((this as *const *const ()).offset(-1) as *const Self);
            *result = me.this.has_current.load(Ordering::Relaxed);
            wc::HRESULT(0)
        }

        unsafe extern "system" fn move_next(
            this: *mut c_void,
            result: *mut bool,
        ) -> wc::HRESULT {
            if result.is_null() {
                return wc::imp::E_POINTER;
            }
            let me = &*((this as *const *const ()).offset(-1) as *const Self);
            me.this.has_current.store(false, Ordering::Relaxed);
            *result = false;
            wc::HRESULT(0)
        }

        unsafe extern "system" fn get_many(
            this: *mut c_void,
            count: u32,
            items: *mut wc::AbiType<HSTRING>,
            actual: *mut u32,
        ) -> wc::HRESULT {
            if actual.is_null() {
                return wc::imp::E_POINTER;
            }
            let me = &*((this as *const *const ()).offset(-1) as *const Self);
            if me.this.has_current.swap(false, Ordering::Relaxed) && count > 0 && !items.is_null()
            {
                let val = me.this.value.clone();
                items.write(core::mem::transmute_copy(&val));
                core::mem::forget(val);
                *actual = 1;
            } else {
                *actual = 0;
            }
            wc::HRESULT(0)
        }
    }

    impl wc::ComObjectInner for SingleStringIterator {
        type Outer = SingleStringIterator_Impl;

        fn into_object(self) -> wc::ComObject<Self> {
            let boxed = wc::imp::Box::new(SingleStringIterator_Impl {
                identity: &SingleStringIterator_Impl::IDENTITY,
                vtables: (&SingleStringIterator_Impl::VTABLES.0,),
                this: self,
                count: wc::imp::WeakRefCount::new(),
            });
            unsafe {
                let ptr = wc::imp::Box::into_raw(boxed);
                wc::ComObject::from_raw(core::ptr::NonNull::new_unchecked(ptr))
            }
        }
    }

    impl IUnknownImpl for SingleStringIterator_Impl {
        type Impl = SingleStringIterator;

        fn get_impl(&self) -> &Self::Impl {
            &self.this
        }

        fn get_impl_mut(&mut self) -> &mut Self::Impl {
            &mut self.this
        }

        fn is_reference_count_one(&self) -> bool {
            self.count.is_one()
        }

        fn into_inner(self) -> Self::Impl {
            self.this
        }

        unsafe fn QueryInterface(
            &self,
            iid: *const GUID,
            interface: *mut *mut c_void,
        ) -> wc::HRESULT {
            if iid.is_null() || interface.is_null() {
                return wc::imp::E_POINTER;
            }
            let iid = &*iid;
            let ptr: *mut c_void = if iid == &IUnknown::IID
                || iid == &IInspectable::IID
                || iid == &<wc::imp::IAgileObject as Interface>::IID
            {
                &self.identity as *const _ as *mut _
            } else if iid == &<IIterator<HSTRING> as Interface>::IID {
                &self.vtables.0 as *const _ as *mut _
            } else {
                core::ptr::null_mut()
            };
            if !ptr.is_null() {
                *interface = ptr;
                self.count.add_ref();
                return wc::HRESULT(0);
            }
            let ptr = self.count.query(iid, &self.identity as *const _ as *mut _);
            *interface = ptr;
            if ptr.is_null() {
                wc::imp::E_NOINTERFACE
            } else {
                wc::HRESULT(0)
            }
        }

        fn AddRef(&self) -> u32 {
            self.count.add_ref()
        }

        unsafe fn Release(self_: *mut Self) -> u32 {
            let remaining = (*self_).count.release();
            if remaining == 0 {
                _ = wc::imp::Box::from_raw(self_);
            }
            remaining
        }

        unsafe fn GetTrustLevel(&self, value: *mut i32) -> wc::HRESULT {
            if value.is_null() {
                return wc::imp::E_POINTER;
            }
            *value = 0;
            wc::HRESULT(0)
        }

        unsafe fn from_inner_ref(inner: &Self::Impl) -> &Self {
            &*((inner as *const Self::Impl as *const *const c_void).sub(2) as *const Self)
        }

        fn to_object(&self) -> wc::ComObject<Self::Impl> {
            self.count.add_ref();
            unsafe {
                wc::ComObject::from_raw(core::ptr::NonNull::new_unchecked(
                    self as *const Self as *mut Self,
                ))
            }
        }

        const INNER_OFFSET_IN_POINTERS: usize = 2;
    }

    impl wc::ComObjectInterface<IIterator<HSTRING>> for SingleStringIterator_Impl {
        fn as_interface_ref(&self) -> wc::InterfaceRef<'_, IIterator<HSTRING>> {
            unsafe { core::mem::transmute(&self.vtables.0) }
        }
    }

    impl From<SingleStringIterator> for IIterator<HSTRING> {
        fn from(this: SingleStringIterator) -> Self {
            wc::ComObject::new(this).into_interface()
        }
    }

    // ---- Composition 实时高斯模糊管线 ----

    #[repr(C)]
    #[allow(non_camel_case_types)]
    struct RTL_OSVERSIONINFOW {
        dw_os_version_info_size: u32,
        dw_major_version: u32,
        dw_minor_version: u32,
        dw_build_number: u32,
        dw_platform_id: u32,
        sz_csd_version: [u16; 128],
    }

    static WIN_BUILD_NUMBER: std::sync::OnceLock<u32> = std::sync::OnceLock::new();

    pub fn windows_build_number() -> u32 {
        *WIN_BUILD_NUMBER.get_or_init(|| unsafe {
            if let Ok(ntdll) = GetModuleHandleW(wc::w!("ntdll.dll")) {
                if let Some(proc_addr) = GetProcAddress(ntdll, wc::s!("RtlGetVersion")) {
                    type RtlGetVersionFn = unsafe extern "system" fn(*mut RTL_OSVERSIONINFOW) -> i32;
                    let rtl_get_version: RtlGetVersionFn = core::mem::transmute(proc_addr);
                    let mut info = RTL_OSVERSIONINFOW {
                        dw_os_version_info_size: std::mem::size_of::<RTL_OSVERSIONINFOW>() as u32,
                        dw_major_version: 0,
                        dw_minor_version: 0,
                        dw_build_number: 0,
                        dw_platform_id: 0,
                        sz_csd_version: [0; 128],
                    };
                    if rtl_get_version(&mut info) == 0 {
                        return info.dw_build_number;
                    }
                }
            }
            0
        })
    }

    pub fn is_windows_11_or_newer() -> bool {
        windows_build_number() >= 22000
    }

    #[repr(C)]
    #[allow(non_camel_case_types)]
    struct ACCENT_POLICY {
        accent_state: u32,
        accent_flags: u32,
        gradient_color: u32,
        animation_id: u32,
    }

    #[repr(C)]
    #[allow(non_camel_case_types)]
    struct WINDOWCOMPOSITIONATTRIBDATA {
        attrib: u32,
        pv_data: *mut c_void,
        cb_data: u32,
    }

    fn enable_host_backdrop(hwnd: HWND) -> bool {
        if windows_build_number() < 17763 {
            return false;
        }
        unsafe {
            let use_host_backdrop = BOOL(1);
            if DwmSetWindowAttribute(
                hwnd,
                DWMWA_USE_HOSTBACKDROPBRUSH,
                &use_host_backdrop as *const _ as *const c_void,
                std::mem::size_of::<BOOL>() as u32,
            )
            .is_ok()
            {
                return true;
            }

            if let Ok(user32) = GetModuleHandleW(wc::w!("user32.dll")) {
                if let Some(proc_addr) =
                    GetProcAddress(user32, wc::s!("SetWindowCompositionAttribute"))
                {
                    type SetWindowCompositionAttributeFn =
                        unsafe extern "system" fn(HWND, *mut WINDOWCOMPOSITIONATTRIBDATA) -> BOOL;
                    let set_wca: SetWindowCompositionAttributeFn = core::mem::transmute(proc_addr);
                    let mut policy = ACCENT_POLICY {
                        accent_state: 5, // ACCENT_ENABLE_HOSTBACKDROP
                        accent_flags: 0,
                        gradient_color: 0,
                        animation_id: 0,
                    };
                    let mut data = WINDOWCOMPOSITIONATTRIBDATA {
                        attrib: 19, // WCA_ACCENT_POLICY
                        pv_data: &mut policy as *mut _ as *mut c_void,
                        cb_data: std::mem::size_of::<ACCENT_POLICY>() as u32,
                    };
                    return set_wca(hwnd, &mut data).as_bool();
                }
            }
            false
        }
    }

    struct WindowBlurSurface {
        _target: DesktopWindowTarget,
        visual: SpriteVisual,
        brush: CompositionEffectBrush,
        _backdrop: CompositionBackdropBrush,
        clip_geometry: CompositionRoundedRectangleGeometry,
        blur_intensity: u8,
        dpi_scale: f32,
        dock_collapsed: bool,
        last_clip_w: f32,
        last_clip_h: f32,
    }

    struct CompositionRuntime {
        _dq_controller: Option<DispatcherQueueController>,
        compositor: Compositor,
        effect_factory: CompositionEffectFactory,
        surfaces: HashMap<isize, WindowBlurSurface>,
    }

    impl CompositionRuntime {
        fn init() -> Result<Self> {
            let dq_controller = if DispatcherQueue::GetForCurrentThread().is_err() {
                let opts = DispatcherQueueOptions {
                    dwSize: std::mem::size_of::<DispatcherQueueOptions>() as u32,
                    threadType: DQTYPE_THREAD_CURRENT,
                    apartmentType: DQTAT_COM_NONE,
                };
                Some(unsafe { CreateDispatcherQueueController(opts)? })
            } else {
                None
            };

            let compositor = Compositor::new()?;
            let source_param: IGraphicsEffectSource =
                CompositionEffectSourceParameter::Create(&HSTRING::from("source"))?.cast()?;
            let effect: IGraphicsEffect = GaussianBlurEffect {
                name: Mutex::new(HSTRING::from("Blur")),
                blur_amount: 0.0,
                source: source_param,
            }
            .into();
            let animatable: IIterable<HSTRING> =
                SingleStringIterable(HSTRING::from("Blur.BlurAmount")).into();
            let effect_factory =
                compositor.CreateEffectFactoryWithProperties(&effect, &animatable)?;
            effect_factory.ExtendedError()?.ok()?;
            let load_status = effect_factory.LoadStatus()?;
            if load_status == CompositionEffectFactoryLoadStatus::EffectTooComplex
                || load_status == CompositionEffectFactoryLoadStatus::Other
            {
                return Err(wc::Error::new(
                    E_FAIL,
                    format!("CompositionEffectFactory failed to load: {:?}", load_status),
                ));
            }

            Ok(Self {
                _dq_controller: dq_controller,
                compositor,
                effect_factory,
                surfaces: HashMap::new(),
            })
        }

        fn create_surface(&self, hwnd: HWND, blur_intensity: u8) -> Result<WindowBlurSurface> {
            if !enable_host_backdrop(hwnd) {
                return Err(wc::Error::new(
                    E_FAIL,
                    "Host backdrop brush is not supported on this Windows build",
                ));
            }
            let interop: ICompositorDesktopInterop = self.compositor.cast()?;
            // isTopmost = false 确保实时模糊层始终位于 WebView2 子窗口之下，绝不遮挡文字与交互控件
            let target = unsafe { interop.CreateDesktopWindowTarget(hwnd, false)? };

            let backdrop = self.compositor.CreateHostBackdropBrush()?;
            let brush = self.effect_factory.CreateBrush()?;
            brush.SetSourceParameter(&HSTRING::from("source"), &backdrop)?;

            let clip_geometry = self.compositor.CreateRoundedRectangleGeometry()?;
            let clip = self
                .compositor
                .CreateGeometricClipWithGeometry(&clip_geometry)?;

            let visual = self.compositor.CreateSpriteVisual()?;
            visual.SetBrush(&brush)?;
            visual.SetClip(&clip)?;
            visual.SetOpacity(0.0)?;
            visual.SetIsVisible(false)?;
            target.SetRoot(&visual)?;

            let mut surface = WindowBlurSurface {
                _target: target,
                visual,
                brush,
                _backdrop: backdrop,
                clip_geometry,
                blur_intensity: 0,
                dpi_scale: 1.0,
                dock_collapsed: false,
                last_clip_w: 0.0,
                last_clip_h: 0.0,
            };
            sync_surface_bounds(&mut surface, hwnd);
            update_surface_blur(&mut surface, blur_intensity);
            Ok(surface)
        }
    }

    thread_local! {
        static COMP_RUNTIME: RefCell<Option<CompositionRuntime>> = const { RefCell::new(None) };
    }

    pub fn blur_intensity_to_params_for_os(
        intensity: u8,
        dpi_scale: f32,
        is_win11: bool,
    ) -> (f32, f32) {
        let clamped = intensity.min(100);
        if clamped == 0 {
            return (0.0, 0.0);
        }
        let scale = dpi_scale.clamp(0.75, 4.0);
        if is_win11 {
            // Win11: 1..=60 fades visual opacity 0.0 -> 1.0 over sharp backdrop (eliminates pre-blur cliff),
            // 30..=100 expands extra Gaussian sigma quadratically up to 60 DIPs (max 120 physical px)
            let opacity = (clamped as f32 / 60.0).clamp(0.0, 1.0);
            let sigma_t = ((clamped as f32 - 30.0) / 70.0).clamp(0.0, 1.0);
            let sigma = (sigma_t * sigma_t * 60.0 * scale).min(120.0);
            (opacity, sigma)
        } else {
            // Win10 1809..22H2: HostBackdropBrush lacks Win11's heavy pre-blur, so drive full Gaussian sigma 0..60 DIPs directly
            let t = clamped as f32 / 100.0;
            let sigma = (t.powf(1.5) * 60.0 * scale).min(120.0);
            (1.0, sigma)
        }
    }

    pub fn blur_intensity_to_params(intensity: u8, dpi_scale: f32) -> (f32, f32) {
        blur_intensity_to_params_for_os(intensity, dpi_scale, is_windows_11_or_newer())
    }

    fn sync_surface_bounds(surface: &mut WindowBlurSurface, hwnd: HWND) {
        let mut rc = RECT::default();
        if unsafe { GetClientRect(hwnd, &mut rc) }.is_err() {
            return;
        }
        let w = (rc.right - rc.left).max(0) as f32;
        let h = (rc.bottom - rc.top).max(0) as f32;
        if w <= 0.0 || h <= 0.0 {
            return;
        }
        let dpi = unsafe { GetDpiForWindow(hwnd) };
        let scale = if dpi > 0 { dpi as f32 / 96.0 } else { 1.0 };
        let radius = 10.0 * scale;

        surface.dpi_scale = scale;
        surface.last_clip_w = w;
        surface.last_clip_h = h;
        let _ = surface.visual.SetSize(Vector2 { X: w, Y: h });
        let _ = surface.clip_geometry.SetSize(Vector2 { X: w, Y: h });
        let _ = surface
            .clip_geometry
            .SetCornerRadius(Vector2 { X: radius, Y: radius });
    }

    fn update_surface_blur(surface: &mut WindowBlurSurface, blur_intensity: u8) {
        let clamped = blur_intensity.min(100);
        surface.blur_intensity = clamped;

        if clamped == 0 || surface.dock_collapsed {
            let _ = surface.visual.SetOpacity(0.0);
            let _ = surface.visual.SetIsVisible(false);
            return;
        }

        let (opacity, sigma) = blur_intensity_to_params(clamped, surface.dpi_scale);
        if let Ok(props) = surface.brush.Properties() {
            let _ = props.InsertScalar(&HSTRING::from("Blur.BlurAmount"), sigma);
        }
        let _ = surface.visual.SetOpacity(opacity);
        let _ = surface.visual.SetIsVisible(true);
    }

    fn with_runtime<F>(f: F)
    where
        F: FnOnce(&mut CompositionRuntime),
    {
        COMP_RUNTIME.with(|cell| {
            let mut opt = cell.borrow_mut();
            if opt.is_none() {
                match CompositionRuntime::init() {
                    Ok(rt) => *opt = Some(rt),
                    Err(_) => return,
                }
            }
            if let Some(ref mut rt) = *opt {
                f(rt);
            }
        });
    }

    pub fn ensure_window_blur_on_main_thread(hwnd: HWND, blur_intensity: u8) {
        let key = hwnd.0 as isize;
        if key == 0 {
            return;
        }
        with_runtime(|rt| {
            if let Some(surface) = rt.surfaces.get_mut(&key) {
                sync_surface_bounds(surface, hwnd);
                update_surface_blur(surface, blur_intensity);
            } else if let Ok(surface) = rt.create_surface(hwnd, blur_intensity) {
                rt.surfaces.insert(key, surface);
            }
        });
    }

    pub fn set_blur_intensity_on_main_thread(hwnd: HWND, blur_intensity: u8) {
        let key = hwnd.0 as isize;
        if key == 0 {
            return;
        }
        let clamped = blur_intensity.min(100);
        with_runtime(|rt| {
            if let Some(surface) = rt.surfaces.get_mut(&key) {
                let bounds_missing = surface.last_clip_w <= 0.0 || surface.last_clip_h <= 0.0;
                if !bounds_missing && surface.blur_intensity == clamped {
                    return;
                }
                if bounds_missing {
                    sync_surface_bounds(surface, hwnd);
                }
                update_surface_blur(surface, clamped);
            } else if let Ok(surface) = rt.create_surface(hwnd, clamped) {
                rt.surfaces.insert(key, surface);
            }
        });
    }

    pub fn sync_blur_bounds_on_main_thread(hwnd: HWND) {
        let key = hwnd.0 as isize;
        if key == 0 {
            return;
        }
        with_runtime(|rt| {
            if let Some(surface) = rt.surfaces.get_mut(&key) {
                let prev_scale = surface.dpi_scale;
                sync_surface_bounds(surface, hwnd);
                if (prev_scale - surface.dpi_scale).abs() > 0.01 {
                    let intensity = surface.blur_intensity;
                    update_surface_blur(surface, intensity);
                }
            }
        });
    }

    pub fn set_dock_collapsed_on_main_thread(hwnd_key: isize, collapsed: bool) {
        if hwnd_key == 0 {
            return;
        }
        with_runtime(|rt| {
            if let Some(surface) = rt.surfaces.get_mut(&hwnd_key) {
                if surface.dock_collapsed == collapsed {
                    return;
                }
                surface.dock_collapsed = collapsed;
                let intensity = surface.blur_intensity;
                update_surface_blur(surface, intensity);
            }
        });
    }

    pub fn destroy_window_blur_on_main_thread(hwnd_key: isize) {
        if hwnd_key == 0 {
            return;
        }
        COMP_RUNTIME.with(|cell| {
            if let Some(ref mut rt) = *cell.borrow_mut() {
                rt.surfaces.remove(&hwnd_key);
            }
        });
    }

    pub fn ensure_window_blur_for_window_on_main_thread(
        window: &WebviewWindow,
        blur_intensity: u8,
    ) {
        if let Ok(raw) = window.hwnd() {
            ensure_window_blur_on_main_thread(HWND(raw.0 as *mut c_void), blur_intensity);
        }
    }

    pub fn sync_blur_bounds_for_window_on_main_thread(window: &WebviewWindow) {
        if let Ok(raw) = window.hwnd() {
            sync_blur_bounds_on_main_thread(HWND(raw.0 as *mut c_void));
        }
    }

    pub fn apply_blur_intensity(
        window: &WebviewWindow,
        blur_intensity: u8,
    ) -> std::result::Result<(), String> {
        let win_clone = window.clone();
        window
            .run_on_main_thread(move || {
                if let Ok(raw) = win_clone.hwnd() {
                    set_blur_intensity_on_main_thread(
                        HWND(raw.0 as *mut c_void),
                        blur_intensity,
                    );
                }
            })
            .map_err(|e| format!("Failed to dispatch apply_blur_intensity: {e}"))
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use windows::core::w;
        use windows::Win32::Foundation::{COLORREF, LPARAM, LRESULT, WPARAM};
        use windows::Win32::Graphics::Gdi::{
            BeginPaint, CreateSolidBrush, DeleteObject, EndPaint, FillRect, GetDC, GetPixel,
            InvalidateRect, ReleaseDC, UpdateWindow, HBRUSH, PAINTSTRUCT,
        };
        use windows::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};
        use windows::Win32::UI::HiDpi::{
            SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
        };
        use windows::Win32::UI::WindowsAndMessaging::{
            CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetWindowRect,
            PeekMessageW, RegisterClassW, SetWindowPos, ShowWindow, TranslateMessage,
            UnregisterClassW, HWND_TOPMOST, MSG, PM_REMOVE, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
            SW_SHOWNOACTIVATE, WM_NCCALCSIZE, WM_PAINT, WNDCLASSW, WS_CAPTION, WS_CLIPSIBLINGS,
            WS_EX_NOREDIRECTIONBITMAP, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP, WS_SYSMENU,
            WS_VISIBLE,
        };

        #[test]
        fn test_composition_gaussian_blur_pipeline() {
            let build = windows_build_number();
            println!("detected windows_build_number = {build}");
            assert!(
                build >= 17763,
                "windows_build_number should report >= 17763 on Win10 1809+/Win11, got {build}"
            );

            assert_eq!(blur_intensity_to_params_for_os(0, 1.0, true), (0.0, 0.0));
            assert!(blur_intensity_to_params_for_os(1, 2.0, true).0 < 0.03);
            assert_eq!(blur_intensity_to_params_for_os(60, 2.0, true).0, 1.0);
            assert!(blur_intensity_to_params_for_os(100, 2.0, true).1 > 100.0);

            assert_eq!(blur_intensity_to_params_for_os(0, 1.0, false), (0.0, 0.0));
            let win10_10 = blur_intensity_to_params_for_os(10, 1.0, false);
            assert_eq!(win10_10.0, 1.0);
            assert!(win10_10.1 > 1.0);
            assert!(blur_intensity_to_params_for_os(50, 1.0, false).1 > 15.0);
            assert!((blur_intensity_to_params_for_os(100, 1.0, false).1 - 60.0).abs() < 0.01);

            unsafe {
                let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
                let hwnd = CreateWindowExW(
                    WS_EX_NOREDIRECTIONBITMAP,
                    w!("STATIC"),
                    w!("VikunjaBlurSmokeTest"),
                    WS_POPUP,
                    0,
                    0,
                    240,
                    160,
                    None,
                    None,
                    None,
                    None,
                )
                .expect("failed to create hidden WS_EX_NOREDIRECTIONBITMAP HWND");

                assert!(
                    enable_host_backdrop(hwnd),
                    "enable_host_backdrop must succeed on Windows 11/10"
                );

                let key = hwnd.0 as isize;
                ensure_window_blur_on_main_thread(hwnd, 0);

                for _ in 0..25 {
                    let mut status = CompositionEffectFactoryLoadStatus::Pending;
                    COMP_RUNTIME.with(|cell| {
                        if let Some(rt) = cell.borrow().as_ref() {
                            if let Ok(s) = rt.effect_factory.LoadStatus() {
                                status = s;
                            }
                        }
                    });
                    if status != CompositionEffectFactoryLoadStatus::Pending {
                        break;
                    }
                    pump_and_wait(20);
                }

                COMP_RUNTIME.with(|cell| {
                    let guard = cell.borrow();
                    let rt = guard.as_ref().expect("CompositionRuntime should initialize");
                    assert!(
                        rt.surfaces.contains_key(&key),
                        "WindowBlurSurface should be attached to HWND"
                    );
                    let hr = rt.effect_factory.ExtendedError().expect("ExtendedError call");
                    let load_status = rt.effect_factory.LoadStatus().expect("LoadStatus call");
                    let hits_id = TEST_EFFECT_ID_HITS.load(Ordering::Relaxed);
                    let hits_map = TEST_PROP_MAP_HITS.load(Ordering::Relaxed);
                    let hits_prop = TEST_GET_PROP_HITS.load(Ordering::Relaxed);
                    let hits_src = TEST_GET_SOURCE_HITS.load(Ordering::Relaxed);
                    println!(
                        "pipeline diag: ExtendedError=0x{:08X} LoadStatus={:?} hits=(id={}, map={}, prop={}, src={})",
                        hr.0, load_status, hits_id, hits_map, hits_prop, hits_src
                    );
                    assert!(hr.is_ok(), "EffectFactory ExtendedError must be S_OK");
                    assert!(
                        load_status == CompositionEffectFactoryLoadStatus::Success
                            || load_status == CompositionEffectFactoryLoadStatus::Pending,
                        "EffectFactory LoadStatus must be Success or Pending, got {:?}",
                        load_status
                    );
                    assert!(hits_id > 0, "GetEffectId should have been invoked");
                    assert!(
                        hits_map > 0,
                        "GetNamedPropertyMapping(BlurAmount) should have been invoked"
                    );
                    assert!(hits_prop >= 3, "GetProperty(0..3) should have been invoked");
                    assert!(hits_src >= 1, "GetSource(0) should have been invoked");
                    let surface = rt.surfaces.get(&key).unwrap();
                    assert!(
                        surface
                            .brush
                            .Properties()
                            .unwrap()
                            .InsertScalar(&HSTRING::from("Blur.BlurAmount"), 15.0)
                            .is_ok(),
                        "InsertScalar Blur.BlurAmount must succeed"
                    );
                });

                set_blur_intensity_on_main_thread(hwnd, 1);
                set_blur_intensity_on_main_thread(hwnd, 50);
                set_blur_intensity_on_main_thread(hwnd, 100);
                sync_blur_bounds_on_main_thread(hwnd);
                set_dock_collapsed_on_main_thread(key, true);
                set_dock_collapsed_on_main_thread(key, false);
                set_blur_intensity_on_main_thread(hwnd, 0);

                COMP_RUNTIME.with(|cell| {
                    let guard = cell.borrow();
                    let rt = guard.as_ref().unwrap();
                    let surface = rt.surfaces.get(&key).unwrap();
                    assert_eq!(surface.blur_intensity, 0);
                    assert!((surface.last_clip_w - 240.0).abs() < 1.0);
                    assert!((surface.last_clip_h - 160.0).abs() < 1.0);
                });

                destroy_window_blur_on_main_thread(key);
                let _ = DestroyWindow(hwnd);
            }
        }

        unsafe extern "system" fn test_backdrop_wnd_proc(
            hwnd: HWND,
            msg: u32,
            wparam: WPARAM,
            lparam: LPARAM,
        ) -> LRESULT {
            if msg == WM_PAINT {
                let mut ps = PAINTSTRUCT::default();
                let hdc = BeginPaint(hwnd, &mut ps);
                let mut rc = RECT::default();
                let _ = GetClientRect(hwnd, &mut rc);
                let mid = (rc.left + rc.right) / 2;
                let left_rc = RECT {
                    left: rc.left,
                    top: rc.top,
                    right: mid,
                    bottom: rc.bottom,
                };
                let right_rc = RECT {
                    left: mid,
                    top: rc.top,
                    right: rc.right,
                    bottom: rc.bottom,
                };
                // COLORREF is 0x00BBGGRR: Magenta RGB(255,0,255) = 0x00FF00FF, Green RGB(0,255,0) = 0x0000FF00
                let magenta = CreateSolidBrush(COLORREF(0x00FF00FF));
                let green = CreateSolidBrush(COLORREF(0x0000FF00));
                let _ = FillRect(hdc, &left_rc, magenta);
                let _ = FillRect(hdc, &right_rc, green);
                let _ = DeleteObject(magenta);
                let _ = DeleteObject(green);
                let _ = EndPaint(hwnd, &ps);
                return LRESULT(0);
            }
            DefWindowProcW(hwnd, msg, wparam, lparam)
        }

        unsafe extern "system" fn test_overlay_wnd_proc(
            hwnd: HWND,
            msg: u32,
            wparam: WPARAM,
            lparam: LPARAM,
        ) -> LRESULT {
            if msg == WM_NCCALCSIZE && wparam.0 != 0 {
                return LRESULT(0);
            }
            DefWindowProcW(hwnd, msg, wparam, lparam)
        }

        fn pump_and_wait(ms: u64) {
            let start = std::time::Instant::now();
            while start.elapsed().as_millis() < ms as u128 {
                unsafe {
                    let mut msg = MSG::default();
                    while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                        let _ = TranslateMessage(&msg);
                        DispatchMessageW(&msg);
                    }
                }
                std::thread::sleep(std::time::Duration::from_millis(16));
            }
        }

        fn sample_screen_rgb(x: i32, y: i32) -> (u8, u8, u8) {
            unsafe {
                let hdc = GetDC(None);
                let c = GetPixel(hdc, x, y);
                let _ = ReleaseDC(None, hdc);
                let raw = c.0;
                ((raw & 0xFF) as u8, ((raw >> 8) & 0xFF) as u8, ((raw >> 16) & 0xFF) as u8)
            }
        }

        struct LiveTestCleanup {
            overlay: Option<HWND>,
            bg: Option<HWND>,
            overlay_class: PCWSTR,
            bg_class: PCWSTR,
        }

        impl Drop for LiveTestCleanup {
            fn drop(&mut self) {
                unsafe {
                    if let Some(hwnd) = self.overlay.take() {
                        destroy_window_blur_on_main_thread(hwnd.0 as isize);
                        let _ = DestroyWindow(hwnd);
                    }
                    if let Some(hwnd) = self.bg.take() {
                        let _ = DestroyWindow(hwnd);
                    }
                    let hinst = GetModuleHandleW(None).unwrap_or_default();
                    let _ = UnregisterClassW(self.overlay_class, hinst);
                    let _ = UnregisterClassW(self.bg_class, hinst);
                }
            }
        }

        #[test]
        #[ignore = "Requires active Windows desktop session and DWM compositor"]
        fn test_live_dwm_host_backdrop_gaussian_blur_pixels() {
            unsafe {
                let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
                let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
                let hinst = GetModuleHandleW(None).expect("GetModuleHandleW");
                let bg_class = w!("VikunjaBlurBackdropTestClass");
                let overlay_class = w!("VikunjaBlurOverlayTestClass");

                let bg_wc = WNDCLASSW {
                    lpfnWndProc: Some(test_backdrop_wnd_proc),
                    hInstance: hinst.into(),
                    lpszClassName: bg_class,
                    hbrBackground: HBRUSH::default(),
                    ..Default::default()
                };
                let overlay_wc = WNDCLASSW {
                    lpfnWndProc: Some(test_overlay_wnd_proc),
                    hInstance: hinst.into(),
                    lpszClassName: overlay_class,
                    hbrBackground: HBRUSH::default(),
                    ..Default::default()
                };
                let _ = RegisterClassW(&bg_wc);
                let _ = RegisterClassW(&overlay_wc);

                let mut cleanup = LiveTestCleanup {
                    overlay: None,
                    bg: None,
                    overlay_class,
                    bg_class,
                };

                let bg_hwnd = CreateWindowExW(
                    WS_EX_TOPMOST | WS_EX_TOOLWINDOW,
                    bg_class,
                    w!("VikunjaBlurBackdropTest"),
                    WS_POPUP | WS_VISIBLE,
                    200,
                    200,
                    320,
                    200,
                    None,
                    None,
                    hinst,
                    None,
                )
                .expect("failed to create backdrop test window");
                cleanup.bg = Some(bg_hwnd);

                let _ = ShowWindow(bg_hwnd, SW_SHOWNOACTIVATE);
                let _ = InvalidateRect(bg_hwnd, None, true);
                let _ = UpdateWindow(bg_hwnd);

                let mut wr = RECT::default();
                GetWindowRect(bg_hwnd, &mut wr).expect("GetWindowRect(bg_hwnd)");
                let win_w = wr.right - wr.left;
                let win_h = wr.bottom - wr.top;

                let overlay_hwnd = CreateWindowExW(
                    WS_EX_NOREDIRECTIONBITMAP | WS_EX_TOOLWINDOW | WS_EX_TOPMOST,
                    overlay_class,
                    w!("VikunjaBlurOverlayTest"),
                    WS_VISIBLE | WS_CLIPSIBLINGS | WS_CAPTION | WS_SYSMENU,
                    wr.left,
                    wr.top,
                    win_w,
                    win_h,
                    None,
                    None,
                    hinst,
                    None,
                )
                .expect("failed to create overlay test window");
                cleanup.overlay = Some(overlay_hwnd);

                let _ = ShowWindow(overlay_hwnd, SW_SHOWNOACTIVATE);
                let _ = SetWindowPos(
                    overlay_hwnd,
                    HWND_TOPMOST,
                    wr.left,
                    wr.top,
                    win_w,
                    win_h,
                    SWP_NOACTIVATE,
                );
                let _ = SetWindowPos(
                    bg_hwnd,
                    overlay_hwnd,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                );

                ensure_window_blur_on_main_thread(overlay_hwnd, 0);
                pump_and_wait(200);

                COMP_RUNTIME.with(|cell| {
                    if let Some(rt) = cell.borrow().as_ref() {
                        let hr = rt.effect_factory.ExtendedError().ok();
                        let load_status = rt.effect_factory.LoadStatus().ok();
                        println!(
                            "live diag: wr=({},{},{},{}) size={}x{} ExtendedError={:?} LoadStatus={:?} hits=(id={}, map={}, prop={}, src={})",
                            wr.left,
                            wr.top,
                            wr.right,
                            wr.bottom,
                            win_w,
                            win_h,
                            hr,
                            load_status,
                            TEST_EFFECT_ID_HITS.load(Ordering::Relaxed),
                            TEST_PROP_MAP_HITS.load(Ordering::Relaxed),
                            TEST_GET_PROP_HITS.load(Ordering::Relaxed),
                            TEST_GET_SOURCE_HITS.load(Ordering::Relaxed),
                        );
                    }
                });

                let mid_x = wr.left + win_w / 2;
                let mid_y = wr.top + win_h / 2;
                let far_left_x = wr.left + win_w / 8;
                let far_right_x = wr.right - win_w / 8;
                let off_16 = (win_w / 15).max(14);
                let seam_left_16_x = mid_x - off_16;
                let seam_right_16_x = mid_x + off_16;
                let near_left_x = mid_x - 6;
                let near_right_x = mid_x + 6;

                let mut snapshots = std::collections::HashMap::new();
                for level in [0u8, 1, 10, 25, 45, 60, 80, 100] {
                    set_blur_intensity_on_main_thread(overlay_hwnd, level);
                    pump_and_wait(200);
                    let far_left = sample_screen_rgb(far_left_x, mid_y);
                    let seam_left_16 = sample_screen_rgb(seam_left_16_x, mid_y);
                    let near_left = sample_screen_rgb(near_left_x, mid_y);
                    let near_right = sample_screen_rgb(near_right_x, mid_y);
                    let seam_right_16 = sample_screen_rgb(seam_right_16_x, mid_y);
                    let far_right = sample_screen_rgb(far_right_x, mid_y);
                    println!(
                        "blur={level:3} | far_L={far_left:?} seam16_L={seam_left_16:?} near_L={near_left:?} | near_R={near_right:?} seam16_R={seam_right_16:?} far_R={far_right:?}"
                    );
                    assert!(
                        far_left.0 > 160 && far_right.1 > 160,
                        "blur={level} must NOT turn black/opaque: far_L={far_left:?}, far_R={far_right:?}"
                    );
                    snapshots.insert(
                        level,
                        (
                            far_left,
                            seam_left_16,
                            near_left,
                            near_right,
                            seam_right_16,
                            far_right,
                        ),
                    );
                }

                let (fl0, _, nl0, nr0, _, fr0) = snapshots[&0];
                assert!(
                    fl0.0 > 220 && fl0.1 < 30 && fl0.2 > 220,
                    "blur=0 far_left must be bright magenta, got {fl0:?}"
                );
                assert!(
                    fr0.0 < 30 && fr0.1 > 220 && fr0.2 < 30,
                    "blur=0 far_right must be bright green, got {fr0:?}"
                );
                assert!(nl0.1 < 10, "blur=0 near_left should be sharp, got {nl0:?}");
                assert!(nr0.0 < 10, "blur=0 near_right should be sharp, got {nr0:?}");

                let (fl1, sl16_1, nl1, _, _, _) = snapshots[&1];
                assert!(
                    fl1.0 > 220 && fl1.2 > 220,
                    "blur=1 far_left must remain bright magenta, got {fl1:?}"
                );
                assert!(
                    sl16_1.1 <= 10 && nl1.1 <= 12,
                    "blur=1 must not jump abruptly (cliff check): seam16_L={sl16_1:?}, near_L={nl1:?}"
                );

                let g1 = snapshots[&1].1 .1;
                let g10 = snapshots[&10].1 .1;
                let g25 = snapshots[&25].1 .1;
                let g45 = snapshots[&45].1 .1;
                let g60 = snapshots[&60].1 .1;
                let g80 = snapshots[&80].1 .1;
                let g100 = snapshots[&100].1 .1;
                assert!(
                    g10 > g1 + 3 && g25 > g10 + 5 && g45 > g25 + 8 && g60 > g45 + 8 && g80 > g60 + 8 && g100 > g80 + 4,
                    "blur progression across seam16_L.G must be smooth and monotonic: 1={g1}, 10={g10}, 25={g25}, 45={g45}, 60={g60}, 80={g80}, 100={g100}"
                );
            }
        }
    }
}

#[cfg(target_os = "windows")]
pub use win_blur::{
    apply_blur_intensity, destroy_window_blur_on_main_thread,
    ensure_window_blur_for_window_on_main_thread, set_dock_collapsed_on_main_thread,
    sync_blur_bounds_for_window_on_main_thread, sync_blur_bounds_on_main_thread,
};

#[cfg(not(target_os = "windows"))]
pub fn destroy_window_blur_on_main_thread(_hwnd_key: isize) {}

#[cfg(not(target_os = "windows"))]
pub fn set_dock_collapsed_on_main_thread(_hwnd_key: isize, _collapsed: bool) {}

#[cfg(not(target_os = "windows"))]
pub fn ensure_window_blur_for_window_on_main_thread(
    _window: &tauri::WebviewWindow,
    _blur_intensity: u8,
) {
}

#[cfg(not(target_os = "windows"))]
pub fn sync_blur_bounds_for_window_on_main_thread(_window: &tauri::WebviewWindow) {}

#[cfg(not(target_os = "windows"))]
pub fn apply_blur_intensity(
    _window: &tauri::WebviewWindow,
    _blur_intensity: u8,
) -> Result<(), String> {
    Ok(())
}
