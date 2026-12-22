// Node-API adapter for one trusted, statically linked Blood reader. No paths, file handles or VM code.
use std::ffi::{c_char, c_int, c_void};
use std::ptr::{null, null_mut};

// As in packages/tui/native/napi.h, use only the stable Node-API symbols provided by the host.
type Handle = *mut c_void;
unsafe extern "C" {
    fn napi_get_cb_info(
        env: Handle,
        info: Handle,
        argc: *mut usize,
        argv: *mut Handle,
        this: *mut Handle,
        data: *mut Handle,
    ) -> c_int;
    fn napi_is_arraybuffer(env: Handle, value: Handle, result: *mut bool) -> c_int;
    fn napi_get_arraybuffer_info(
        env: Handle,
        value: Handle,
        data: *mut Handle,
        len: *mut usize,
    ) -> c_int;
    fn napi_get_null(env: Handle, result: *mut Handle) -> c_int;
    fn napi_create_string_latin1(
        env: Handle,
        buf: *const c_char,
        len: usize,
        value: *mut Handle,
    ) -> c_int;
    fn napi_create_string_utf16(
        env: Handle,
        buf: *const u16,
        len: usize,
        value: *mut Handle,
    ) -> c_int;
    fn napi_throw_error(env: Handle, code: *const c_char, message: *const c_char) -> c_int;
    fn napi_create_function(
        env: Handle,
        name: *const c_char,
        len: usize,
        callback: unsafe extern "C" fn(Handle, Handle) -> Handle,
        data: Handle,
        value: *mut Handle,
    ) -> c_int;
}

enum Encoded {
    Ascii(String),
    Utf16(Vec<u16>),
}

unsafe extern "C" fn read(env: Handle, info: Handle) -> Handle {
    let mut argc = 1;
    let mut arg = null_mut();
    let mut len = 0;
    let mut data = null_mut();
    let mut is_buffer = false;
    // SAFETY: the callback owns live handles. Accept only ordinary ArrayBuffers, not
    // SharedArrayBuffers or views that might expose unrelated bytes from a Node pool.
    unsafe {
        if napi_get_cb_info(env, info, &mut argc, &mut arg, null_mut(), null_mut()) != 0
            || argc != 1
            || napi_is_arraybuffer(env, arg, &mut is_buffer) != 0
            || !is_buffer
            || napi_get_arraybuffer_info(env, arg, &mut data, &mut len) != 0
            || data.is_null()
            || !(10..=51210).contains(&len)
        {
            napi_throw_error(env, null(), c"Invalid bread input".as_ptr());
            return null_mut();
        }
    }
    let result = std::panic::catch_unwind(|| {
        // SAFETY: no Node call, JS re-entry or reference escape during this synchronous
        // borrow. The non-shared backing store stays alive and cannot be detached.
        let bytes = unsafe { std::slice::from_raw_parts(data.cast::<u8>(), len) };
        std::str::from_utf8(bytes).ok().map(|input| {
            bread::run(input, 150_000).map(|output| {
                if output.is_ascii() {
                    Encoded::Ascii(output)
                } else {
                    Encoded::Utf16(output.encode_utf16().collect())
                }
            })
        })
    });
    let mut value = null_mut();
    // SAFETY: Node copies exactly the supplied length before the output is dropped.
    unsafe {
        let status = match result {
            Ok(Some(Ok(Encoded::Ascii(output)))) => {
                napi_create_string_latin1(env, output.as_ptr().cast(), output.len(), &mut value)
            }
            Ok(Some(Ok(Encoded::Utf16(utf16)))) => {
                napi_create_string_utf16(env, utf16.as_ptr(), utf16.len(), &mut value)
            }
            // Let Pi decode invalid UTF-8 with its usual replacement characters.
            Ok(None) => napi_get_null(env, &mut value),
            Ok(Some(Err(err))) => {
                let message = std::ffi::CString::new(format!("Blood bread failed: {err}"))
                    .unwrap_or_else(|_| c"Blood bread failed".to_owned());
                napi_throw_error(env, null(), message.as_ptr());
                return null_mut();
            }
            Err(_) => {
                napi_throw_error(env, null(), c"Blood bread failed".as_ptr());
                return null_mut();
            }
        };
        if status != 0 {
            napi_throw_error(env, null(), c"Cannot return bread output".as_ptr());
            return null_mut();
        }
        value
    }
}

#[unsafe(no_mangle)]
unsafe extern "C" fn napi_register_module_v1(env: Handle, _exports: Handle) -> Handle {
    let mut function = null_mut();
    // SAFETY: called by Node with a live environment; the callback holds no persistent JS state.
    unsafe {
        if napi_create_function(env, c"bread".as_ptr(), 5, read, null_mut(), &mut function) != 0 {
            napi_throw_error(env, null(), c"Cannot load bread".as_ptr());
            return null_mut();
        }
    }
    function
}
